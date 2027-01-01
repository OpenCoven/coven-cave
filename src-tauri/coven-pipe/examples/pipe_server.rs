//! A stand-in for Coven, for tests: answers HTTP on a pipe whose owner and
//! access list the test chooses.
//!
//! `pipe_server <pipe path> <access>`, where access is `coven` (what Coven
//! sets), `everyone` (also open to others) or `other-owner`.

#[cfg(not(windows))]
fn main() {
    eprintln!("Windows only");
    std::process::exit(2);
}

#[cfg(windows)]
fn main() -> std::io::Result<()> {
    server::run()
}

#[cfg(windows)]
mod server {
    use coven_pipe::account::CurrentUser;
    use std::{
        fs::File,
        io::{self, Read, Write},
        mem::size_of,
        os::windows::io::{AsRawHandle, FromRawHandle},
        ptr,
    };
    use windows_sys::Win32::{
        Foundation::{GetLastError, ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE},
        Security::{
            Authorization::{
                ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
                SDDL_REVISION_1,
            },
            SECURITY_ATTRIBUTES,
        },
        Storage::FileSystem::{FlushFileBuffers, PIPE_ACCESS_DUPLEX},
        System::Pipes::{
            ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_UNLIMITED_INSTANCES,
        },
    };

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain([0]).collect()
    }

    fn current_user() -> io::Result<String> {
        let user = CurrentUser::read()?;
        let mut text = ptr::null_mut();
        // SAFETY: the account is valid while `user` lives; Windows allocates
        // `text`, and this short-lived process leaves it to be freed at exit.
        unsafe {
            if ConvertSidToStringSidW(user.sid(), &mut text) == 0 {
                return Err(io::Error::last_os_error());
            }
            let length = (0..).take_while(|&i| *text.add(i) != 0).count();
            Ok(String::from_utf16_lossy(std::slice::from_raw_parts(
                text, length,
            )))
        }
    }

    fn instance(name: &[u16], access: &SECURITY_ATTRIBUTES) -> io::Result<File> {
        // SAFETY: the name ends in a zero and `access` outlives the call.
        let handle = unsafe {
            CreateNamedPipeW(
                name.as_ptr(),
                PIPE_ACCESS_DUPLEX,
                0,
                PIPE_UNLIMITED_INSTANCES,
                65_536,
                65_536,
                0,
                access,
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: the handle is new and has no other owner.
        Ok(unsafe { File::from_raw_handle(handle) })
    }

    pub fn run() -> io::Result<()> {
        let mut args = std::env::args().skip(1);
        let (Some(path), Some(access)) = (args.next(), args.next()) else {
            return Err(io::Error::other("usage: pipe_server <pipe path> <access>"));
        };
        let me = current_user()?;
        let sddl = wide(&match access.as_str() {
            "coven" => format!("O:{me}D:(A;;GA;;;OW)"),
            "everyone" => format!("O:{me}D:(A;;GA;;;OW)(A;;GA;;;WD)"),
            // Administrators own it; everyone may open it, so only the owner is wrong.
            "other-owner" => "O:BAD:(A;;GA;;;WD)".to_owned(),
            other => return Err(io::Error::other(format!("unknown access: {other}"))),
        });
        let mut descriptor = ptr::null_mut();
        // SAFETY: the text ends in a zero and `descriptor` is writable. The
        // server needs the descriptor until it exits, so it is never freed.
        if unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut descriptor,
                ptr::null_mut(),
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        let attributes = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor,
            bInheritHandle: 0,
        };
        let name = wide(&path);
        let mut next = instance(&name, &attributes)?;
        println!("ready");
        loop {
            // SAFETY: `next` is a pipe this process serves.
            let connected = unsafe { ConnectNamedPipe(next.as_raw_handle(), ptr::null_mut()) } != 0
                // SAFETY: reads this thread's last error.
                || unsafe { GetLastError() } == ERROR_PIPE_CONNECTED;
            let client = std::mem::replace(&mut next, instance(&name, &attributes)?);
            if connected {
                std::thread::spawn(move || answer(client));
            }
        }
    }

    /// Replies with the request's first line, then its body.
    fn answer(mut pipe: File) {
        let mut request = Vec::new();
        let mut chunk = [0; 4096];
        let body_at = loop {
            match pipe.read(&mut chunk) {
                Ok(read @ 1..) => request.extend(&chunk[..read]),
                // Connected and left without asking anything.
                _ => return println!("closed without a request"),
            }
            if let Some(end) = request.windows(4).position(|four| four == b"\r\n\r\n") {
                break end + 4;
            }
        };
        let head = String::from_utf8_lossy(&request[..body_at]).into_owned();
        let length = head
            .lines()
            .filter_map(|line| line.split_once(": "))
            .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
            .and_then(|(_, value)| value.parse().ok())
            .unwrap_or(0);
        while request.len() < body_at + length {
            match pipe.read(&mut chunk) {
                Ok(read @ 1..) => request.extend(&chunk[..read]),
                _ => return,
            }
        }
        let first = head.lines().next().unwrap_or_default();
        println!("asked {first}");
        let body = [first.as_bytes(), b"\n", &request[body_at..]].concat();
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = pipe.write_all(head.as_bytes());
        let _ = pipe.write_all(&body);
        // SAFETY: both calls take the pipe this thread owns. Flushing waits for
        // the client to read everything before the connection closes.
        unsafe {
            FlushFileBuffers(pipe.as_raw_handle());
            DisconnectNamedPipe(pipe.as_raw_handle());
        }
    }
}
