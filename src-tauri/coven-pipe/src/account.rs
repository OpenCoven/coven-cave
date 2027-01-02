//! The Windows account this process runs as.

use std::{io, ptr};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE},
    Security::{GetTokenInformation, TokenUser, PSID, TOKEN_QUERY, TOKEN_USER},
    System::Threading::{GetCurrentProcess, OpenProcessToken},
};

/// Owns the buffer Windows wrote the account into.
pub struct CurrentUser(Vec<u64>);

impl CurrentUser {
    pub fn read() -> io::Result<Self> {
        let mut token: HANDLE = ptr::null_mut();
        // SAFETY: the process handle is always valid and `token` is writable.
        if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let user = Self::from_token(token);
        // SAFETY: this function opened the token and nothing else holds it.
        unsafe { CloseHandle(token) };
        user
    }

    fn from_token(token: HANDLE) -> io::Result<Self> {
        let mut size = 0;
        // SAFETY: a null buffer of size zero only asks how much room is needed.
        unsafe { GetTokenInformation(token, TokenUser, ptr::null_mut(), 0, &mut size) };
        // u64 keeps the structure aligned.
        let mut buffer = vec![0_u64; (size as usize).div_ceil(8)];
        if size == 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: the buffer holds at least `size` bytes.
        let read = unsafe {
            GetTokenInformation(
                token,
                TokenUser,
                buffer.as_mut_ptr().cast(),
                size,
                &mut size,
            )
        };
        if read == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Self(buffer))
    }

    /// Valid for as long as `self` is.
    pub fn sid(&self) -> PSID {
        // SAFETY: `read` filled the buffer with a TOKEN_USER.
        unsafe { (*self.0.as_ptr().cast::<TOKEN_USER>()).User.Sid }
    }
}
