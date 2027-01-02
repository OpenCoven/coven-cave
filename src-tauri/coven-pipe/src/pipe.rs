//! Opens the pipe, then checks the open connection itself. Checking by name
//! first would leave a gap in which the pipe could change hands.

use crate::{access::is_owner_only_entry, account::CurrentUser};
use std::{
    mem::size_of,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr, slice,
};
use windows_sys::Win32::{
    Foundation::{
        GetLastError, LocalFree, ERROR_FILE_NOT_FOUND, ERROR_PIPE_BUSY, GENERIC_READ,
        GENERIC_WRITE, INVALID_HANDLE_VALUE,
    },
    Security::{
        AclSizeInformation,
        Authorization::{GetSecurityInfo, SE_KERNEL_OBJECT},
        EqualSid, GetAce, GetAclInformation, ACE_HEADER, ACL, ACL_SIZE_INFORMATION,
        DACL_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION, PSID,
    },
    Storage::FileSystem::{
        CreateFileW, GetFileType, FILE_FLAG_OVERLAPPED, FILE_TYPE_PIPE, OPEN_EXISTING,
        READ_CONTROL, SECURITY_IDENTIFICATION, SECURITY_SQOS_PRESENT,
    },
};

/// Why there is no connection. Each has a code the server can act on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// The name is not a pipe on this computer.
    NotALocalPipe,
    /// Nothing is listening.
    NotFound,
    /// Every listener is taken for a moment; ask again.
    Busy,
    /// Another account owns it.
    WrongOwner,
    /// This account owns it, but others may use it too.
    OpenToOthers,
    /// Windows refused, with its error number.
    Windows(u32),
}

impl Refusal {
    pub fn code(self) -> &'static str {
        match self {
            Self::NotALocalPipe => "COVEN_PIPE_NOT_LOCAL",
            Self::NotFound => "ENOENT",
            Self::Busy => "EBUSY",
            Self::WrongOwner => "COVEN_PIPE_WRONG_OWNER",
            Self::OpenToOthers => "COVEN_PIPE_OPEN_TO_OTHERS",
            Self::Windows(_) => "COVEN_PIPE_UNCHECKED",
        }
    }

    pub fn message(self) -> String {
        match self {
            Self::NotALocalPipe => "not a pipe on this computer".into(),
            Self::NotFound => "no pipe has that name".into(),
            Self::Busy => "the pipe is busy".into(),
            Self::WrongOwner => "the pipe belongs to another account".into(),
            Self::OpenToOthers => "other accounts can use the pipe".into(),
            Self::Windows(error) => format!("Windows error {error}"),
        }
    }
}

/// Connects to `path` and returns the connection only if this account owns the
/// pipe and nobody else may use it. Never waits.
pub fn open_owned(path: &str) -> Result<OwnedHandle, Refusal> {
    // A second separator could lead out of the pipe folder.
    let name = path.strip_prefix(r"\\.\pipe\").unwrap_or_default();
    if name.is_empty() || name.contains(['\\', '/', '\0']) {
        return Err(Refusal::NotALocalPipe);
    }
    let wide: Vec<u16> = path.encode_utf16().chain([0]).collect();
    // SECURITY_IDENTIFICATION stops the other end from acting as this account.
    // Node needs the connection to be overlapped.
    // SAFETY: the path ends in a zero and the optional pointers are null.
    let handle = unsafe {
        CreateFileW(
            wide.as_ptr(),
            GENERIC_READ | GENERIC_WRITE | READ_CONTROL,
            0,
            ptr::null(),
            OPEN_EXISTING,
            FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION,
            ptr::null_mut(),
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        // SAFETY: reads this thread's last error.
        return Err(match unsafe { GetLastError() } {
            ERROR_FILE_NOT_FOUND => Refusal::NotFound,
            ERROR_PIPE_BUSY => Refusal::Busy,
            error => Refusal::Windows(error),
        });
    }
    // SAFETY: the handle is new and has no other owner.
    let pipe = unsafe { OwnedHandle::from_raw_handle(handle) };
    // SAFETY: the handle is open.
    if unsafe { GetFileType(pipe.as_raw_handle()) } != FILE_TYPE_PIPE {
        return Err(Refusal::NotALocalPipe);
    }
    check(&pipe)?;
    Ok(pipe)
}

fn check(pipe: &OwnedHandle) -> Result<(), Refusal> {
    let me = CurrentUser::read()
        .map_err(|error| Refusal::Windows(error.raw_os_error().unwrap_or_default() as u32))?;
    let mut owner: PSID = ptr::null_mut();
    let mut access: *mut ACL = ptr::null_mut();
    let mut descriptor = ptr::null_mut();
    // SAFETY: the handle is open and the output pointers are writable. `owner`
    // and `access` point into `descriptor`, which is freed after their last use.
    unsafe {
        let status = GetSecurityInfo(
            pipe.as_raw_handle(),
            SE_KERNEL_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            ptr::null_mut(),
            &mut access,
            ptr::null_mut(),
            &mut descriptor,
        );
        if status != 0 {
            return Err(Refusal::Windows(status));
        }
        let result = if owner.is_null() || EqualSid(owner, me.sid()) == 0 {
            Err(Refusal::WrongOwner)
        } else if !only_the_owner(access) {
            Err(Refusal::OpenToOthers)
        } else {
            Ok(())
        };
        LocalFree(descriptor);
        result
    }
}

/// A missing access list means everyone is allowed.
///
/// # Safety
/// `access` is null or an access list Windows returned.
unsafe fn only_the_owner(access: *const ACL) -> bool {
    if access.is_null() {
        return false;
    }
    let mut size = ACL_SIZE_INFORMATION {
        AceCount: 0,
        AclBytesInUse: 0,
        AclBytesFree: 0,
    };
    let mut entry = ptr::null_mut();
    if GetAclInformation(
        access,
        (&mut size as *mut ACL_SIZE_INFORMATION).cast(),
        size_of::<ACL_SIZE_INFORMATION>() as u32,
        AclSizeInformation,
    ) == 0
        || size.AceCount != 1
        || GetAce(access, 0, &mut entry) == 0
    {
        return false;
    }
    // Never read past the end of the list, whatever size the entry claims.
    let start = entry as usize - access as usize;
    let room = (size.AclBytesInUse as usize).saturating_sub(start);
    if room < size_of::<ACE_HEADER>() {
        return false;
    }
    let length = usize::from((*entry.cast::<ACE_HEADER>()).AceSize);
    length <= room && is_owner_only_entry(slice::from_raw_parts(entry.cast::<u8>(), length))
}
