//! The Node side: `openOwnedPipe(path)` returns a file descriptor for
//! `new net.Socket({ fd })`, or throws an error whose `code` says why not.

use crate::pipe::{open_owned, Refusal};
use napi_sys as napi;
use std::{ffi::c_void, os::windows::io::IntoRawHandle, ptr, sync::OnceLock};
use windows_sys::{
    core::s,
    Win32::{
        Foundation::{CloseHandle, HANDLE},
        System::LibraryLoader::{GetModuleHandleW, GetProcAddress},
    },
};

type OpenOsfHandle = unsafe extern "C" fn(HANDLE) -> i32;

/// Node's own function for this. It must be Node's, because each copy of the C
/// library keeps its own table of descriptors.
static OPEN_OSFHANDLE: OnceLock<OpenOsfHandle> = OnceLock::new();

/// # Safety
/// Node calls this once, when it loads the module.
#[no_mangle]
pub unsafe extern "C" fn napi_register_module_v1(
    env: napi::napi_env,
    exports: napi::napi_value,
) -> napi::napi_value {
    napi::setup();
    // SAFETY: null names the running program, node.exe, which exports libuv.
    if let Some(found) = GetProcAddress(GetModuleHandleW(ptr::null()), s!("uv_open_osfhandle")) {
        let found: OpenOsfHandle = std::mem::transmute(found);
        let _ = OPEN_OSFHANDLE.set(found);
    }
    let mut function = ptr::null_mut();
    let name = c"openOwnedPipe";
    if napi::napi_create_function(
        env,
        name.as_ptr(),
        name.count_bytes() as isize,
        Some(open_owned_pipe),
        ptr::null_mut(),
        &mut function,
    ) == napi::Status::napi_ok
    {
        napi::napi_set_named_property(env, exports, name.as_ptr(), function);
    }
    exports
}

unsafe extern "C" fn open_owned_pipe(
    env: napi::napi_env,
    info: napi::napi_callback_info,
) -> napi::napi_value {
    let mut result = ptr::null_mut();
    match path_argument(env, info).and_then(|path| descriptor_for(&path)) {
        Ok(descriptor) => {
            napi::napi_create_int32(env, descriptor, &mut result);
        }
        Err(refusal) => throw(env, refusal),
    }
    result
}

fn descriptor_for(path: &str) -> Result<i32, Refusal> {
    let open_osfhandle = OPEN_OSFHANDLE.get().ok_or(Refusal::Windows(0))?;
    let handle = open_owned(path)?.into_raw_handle();
    // SAFETY: the handle is open, and on success the descriptor owns it.
    let descriptor = unsafe { open_osfhandle(handle) };
    if descriptor < 0 {
        // SAFETY: no descriptor took the handle.
        unsafe { CloseHandle(handle) };
        return Err(Refusal::Windows(0));
    }
    Ok(descriptor)
}

/// # Safety
/// `env` and `info` come from the call Node is making.
unsafe fn path_argument(
    env: napi::napi_env,
    info: napi::napi_callback_info,
) -> Result<String, Refusal> {
    let mut count = 1;
    let mut argument = ptr::null_mut();
    napi::napi_get_cb_info(
        env,
        info,
        &mut count,
        &mut argument,
        ptr::null_mut(),
        ptr::null_mut::<*mut c_void>(),
    );
    // Windows allows 256 characters in a pipe's name. Node cuts text that
    // doesn't fit, so a full buffer is refused.
    let mut buffer = [0_u16; 512];
    let mut length = 0;
    let read = count == 1
        && napi::napi_get_value_string_utf16(
            env,
            argument,
            buffer.as_mut_ptr(),
            buffer.len(),
            &mut length,
        ) == napi::Status::napi_ok
        && length < buffer.len() - 1;
    if !read {
        return Err(Refusal::NotALocalPipe);
    }
    String::from_utf16(&buffer[..length]).map_err(|_| Refusal::NotALocalPipe)
}

/// # Safety
/// `env` comes from the call Node is making.
unsafe fn throw(env: napi::napi_env, refusal: Refusal) {
    let text = |text: &str| {
        let mut value = ptr::null_mut();
        napi::napi_create_string_utf8(env, text.as_ptr().cast(), text.len() as isize, &mut value);
        value
    };
    let mut error = ptr::null_mut();
    napi::napi_create_error(
        env,
        text(refusal.code()),
        text(&refusal.message()),
        &mut error,
    );
    napi::napi_throw(env, error);
}
