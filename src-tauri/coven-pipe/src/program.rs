//! Which program serves an open pipe. Cave only records this for now: the right
//! account running another program can be honest, such as a Coven built from
//! source (#7256).

use std::{
    io,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
};
use windows_sys::Win32::{
    Foundation::HANDLE,
    System::{
        Pipes::GetNamedPipeServerProcessId,
        Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
    },
};

/// The longest path Windows allows, in UTF-16 units.
const LONGEST_PATH: usize = 32_768;

/// The full path of the program that made `pipe`.
///
/// # Safety
/// `pipe` is an open pipe and stays open during the call.
pub unsafe fn server_program(pipe: HANDLE) -> io::Result<String> {
    let mut id = 0;
    if GetNamedPipeServerProcessId(pipe, &mut id) == 0 {
        return Err(io::Error::last_os_error());
    }
    let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, id);
    if process.is_null() {
        return Err(io::Error::last_os_error());
    }
    let process = OwnedHandle::from_raw_handle(process);
    let mut path = vec![0_u16; LONGEST_PATH];
    let mut length = LONGEST_PATH as u32;
    if QueryFullProcessImageNameW(
        process.as_raw_handle(),
        PROCESS_NAME_WIN32,
        path.as_mut_ptr(),
        &mut length,
    ) == 0
    {
        return Err(io::Error::last_os_error());
    }
    String::from_utf16(&path[..length as usize]).map_err(io::Error::other)
}
