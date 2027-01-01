//! The Node side: `openOwnedPipe(path)` returns a file descriptor for
//! `new net.Socket({ fd })`, or throws an error whose `code` says why not.
//! `pipeServerProgram(fd)` returns the path of the program serving it, or null.

use crate::{
    pipe::{open_owned, Refusal},
    program::server_program,
};
use napi_sys as napi;
use std::{
    ffi::{c_void, CStr},
    os::windows::io::IntoRawHandle,
    ptr,
    sync::OnceLock,
};
use windows_sys::{
    core::s,
    Win32::{
        Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE},
        System::LibraryLoader::{GetModuleHandleW, GetProcAddress},
    },
};

type OpenOsfHandle = unsafe extern "C" fn(HANDLE) -> i32;

/// Node's own function for this. It must be Node's, because each copy of the C
/// library keeps its own table of descriptors.
static OPEN_OSFHANDLE: OnceLock<OpenOsfHandle> = OnceLock::new();

type GetOsfHandle = unsafe extern "C" fn(i32) -> HANDLE;

/// The way back, from Node's descriptor to the connection.
static GET_OSFHANDLE: OnceLock<GetOsfHandle> = OnceLock::new();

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
    if let Some(found) = GetProcAddress(GetModuleHandleW(ptr::null()), s!("uv_get_osfhandle")) {
        let found: GetOsfHandle = std::mem::transmute(found);
        let _ = GET_OSFHANDLE.set(found);
    }
    export(env, exports, c"openOwnedPipe", open_owned_pipe);
    export(env, exports, c"pipeServerProgram", pipe_server_program);
    exports
}

/// # Safety
/// `env` and `exports` come from Node, while it loads the module.
unsafe fn export(
    env: napi::napi_env,
    exports: napi::napi_value,
    name: &CStr,
    call: unsafe extern "C" fn(napi::napi_env, napi::napi_callback_info) -> napi::napi_value,
) {
    let mut function = ptr::null_mut();
    if napi::napi_create_function(
        env,
        name.as_ptr(),
        name.count_bytes() as isize,
        Some(call),
        ptr::null_mut(),
        &mut function,
    ) == napi::Status::napi_ok
    {
        napi::napi_set_named_property(env, exports, name.as_ptr(), function);
    }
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

/// Null for anything Windows won't name, so a caller can't mistake it for a path.
unsafe extern "C" fn pipe_server_program(
    env: napi::napi_env,
    info: napi::napi_callback_info,
) -> napi::napi_value {
    let mut result = ptr::null_mut();
    match program_for(env, info) {
        Some(path) => {
            napi::napi_create_string_utf8(
                env,
                path.as_ptr().cast(),
                path.len() as isize,
                &mut result,
            );
        }
        None => {
            napi::napi_get_null(env, &mut result);
        }
    }
    result
}

/// # Safety
/// `env` and `info` come from the call Node is making, whose argument is an
/// open descriptor: the C library ends the process for one it doesn't know.
unsafe fn program_for(env: napi::napi_env, info: napi::napi_callback_info) -> Option<String> {
    let argument = first_argument(env, info)?;
    let mut descriptor = -1;
    if napi::napi_get_value_int32(env, argument, &mut descriptor) != napi::Status::napi_ok
        || descriptor < 0
    {
        return None;
    }
    let pipe = GET_OSFHANDLE.get()?(descriptor);
    if pipe.is_null() || pipe == INVALID_HANDLE_VALUE {
        return None;
    }
    server_program(pipe).ok()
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
unsafe fn first_argument(
    env: napi::napi_env,
    info: napi::napi_callback_info,
) -> Option<napi::napi_value> {
    let mut count = 1;
    let mut argument = ptr::null_mut();
    let status = napi::napi_get_cb_info(
        env,
        info,
        &mut count,
        &mut argument,
        ptr::null_mut(),
        ptr::null_mut::<*mut c_void>(),
    );
    (status == napi::Status::napi_ok && count == 1).then_some(argument)
}

/// # Safety
/// `env` and `info` come from the call Node is making.
unsafe fn path_argument(
    env: napi::napi_env,
    info: napi::napi_callback_info,
) -> Result<String, Refusal> {
    let argument = first_argument(env, info).ok_or(Refusal::NotALocalPipe)?;
    // Windows allows 256 characters in a pipe's name. Node cuts text that
    // doesn't fit, so a full buffer is refused.
    let mut buffer = [0_u16; 512];
    let mut length = 0;
    let read = napi::napi_get_value_string_utf16(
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
