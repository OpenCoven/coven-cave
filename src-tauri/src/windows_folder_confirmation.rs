//! Windows Hello prompt for confirming a project folder (#6524).
//!
//! The Node sidecar already knows where this executable is, through
//! `OUTSIDE_JOB_LAUNCHER_ENV`. It runs it with [`HELPER_FLAG`] and one
//! sentence naming the project and folder. Nothing else starts: the process
//! shows one fresh prompt and exits with the answer. It keeps no token, reads
//! no setting, and has no password or other fallback of its own. The exit codes
//! are the macOS helper's (`native/confirm-project-folder.swift`).
use std::ffi::{OsStr, OsString};

const HELPER_FLAG: &str = "--coven-confirm-project-folder";
/// Names the folder a person is asked about, so it must arrive whole.
const MAX_REASON_CHARS: usize = 2048;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub(super) enum Outcome {
    Approved,
    /// Asked, and not approved. Asking again may work.
    Declined,
    /// No prompt can appear for this person on this computer.
    Unavailable,
}

impl Outcome {
    pub(super) fn exit_code(self) -> i32 {
        match self {
            Outcome::Approved => 0,
            Outcome::Declined => 1,
            Outcome::Unavailable => 2,
        }
    }
}

/// `UserConsentVerificationResult`. Only `Verified` approves, and a value from
/// a later Windows is not an approval.
fn verification_outcome(result: i32) -> Outcome {
    match result {
        0 => Outcome::Approved,
        // DeviceNotPresent, NotConfiguredForUser, DisabledByPolicy.
        1..=3 => Outcome::Unavailable,
        // DeviceBusy, RetriesExhausted, Canceled.
        _ => Outcome::Declined,
    }
}

/// `UserConsentVerifierAvailability`: `None` when a prompt can appear.
fn availability_outcome(availability: i32) -> Option<Outcome> {
    match availability {
        0 => None,
        // DeviceBusy clears by itself.
        4 => Some(Outcome::Declined),
        _ => Some(Outcome::Unavailable),
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Request {
    Other,
    Malformed,
    Confirm(String),
}

fn parse_request(mut args: impl Iterator<Item = OsString>) -> Request {
    if args.next().as_deref() != Some(OsStr::new(HELPER_FLAG)) {
        return Request::Other;
    }
    let reason = args.next().and_then(|reason| reason.into_string().ok());
    match (reason, args.next()) {
        (Some(reason), None)
            if !reason.trim().is_empty() && reason.chars().count() <= MAX_REASON_CHARS =>
        {
            Request::Confirm(reason)
        }
        _ => Request::Malformed,
    }
}

#[cfg(target_os = "windows")]
pub(super) fn run_folder_confirmation_if_requested() -> Option<i32> {
    match parse_request(std::env::args_os().skip(1)) {
        Request::Other => None,
        Request::Malformed => Some(Outcome::Unavailable.exit_code()),
        // A Windows error means no prompt was answered, so it never approves.
        Request::Confirm(reason) => Some(
            hello::ask(&reason)
                .unwrap_or(Outcome::Unavailable)
                .exit_code(),
        ),
    }
}

#[cfg(target_os = "windows")]
mod hello {
    use super::{availability_outcome, verification_outcome, Outcome};
    use std::time::{Duration, Instant};
    use windows::core::{factory, w, Result, RuntimeType, HSTRING};
    use windows::Security::Credentials::UI::{UserConsentVerificationResult, UserConsentVerifier};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::{
        IUserConsentVerifierInterop, RoInitialize, RO_INIT_SINGLETHREADED,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DispatchMessageW, GetSystemMetrics, PeekMessageW, SetForegroundWindow,
        TranslateMessage, MSG, PM_REMOVE, SM_CXSCREEN, SM_CYSCREEN, WS_EX_TOOLWINDOW,
        WS_EX_TOPMOST, WS_POPUP, WS_VISIBLE,
    };
    use windows_future::{AsyncStatus, IAsyncOperation};

    /// Ends before the sidecar gives up at 90 seconds.
    const DEADLINE: Duration = Duration::from_secs(85);

    /// The prompt opens in front of a window this process owns. Without one it
    /// can open behind Cave, where nobody sees it.
    fn anchor() -> Result<HWND> {
        unsafe {
            let window = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                w!("STATIC"),
                w!("Coven Cave"),
                WS_POPUP | WS_VISIBLE,
                GetSystemMetrics(SM_CXSCREEN) / 2,
                GetSystemMetrics(SM_CYSCREEN) / 2,
                1,
                1,
                None,
                None,
                None,
                None,
            )?;
            let _ = SetForegroundWindow(window);
            Ok(window)
        }
    }

    /// The answer, or `None` when the deadline passed first. Windows delivers it
    /// through this thread's message queue, so the queue has to keep moving.
    fn finish<T: RuntimeType + 'static>(
        operation: &IAsyncOperation<T>,
        started: Instant,
    ) -> Result<Option<T>> {
        while operation.Status()? == AsyncStatus::Started {
            if started.elapsed() > DEADLINE {
                let _ = operation.Cancel();
                return Ok(None);
            }
            let mut message = MSG::default();
            while unsafe { PeekMessageW(&mut message, None, 0, 0, PM_REMOVE) }.as_bool() {
                unsafe {
                    let _ = TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        operation.GetResults().map(Some)
    }

    pub(super) fn ask(reason: &str) -> Result<Outcome> {
        unsafe { RoInitialize(RO_INIT_SINGLETHREADED)? };
        let started = Instant::now();
        let Some(availability) = finish(&UserConsentVerifier::CheckAvailabilityAsync()?, started)?
        else {
            return Ok(Outcome::Unavailable);
        };
        if let Some(outcome) = availability_outcome(availability.0) {
            return Ok(outcome);
        }
        let window = anchor()?;
        let verifier = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
        let prompt: IAsyncOperation<UserConsentVerificationResult> =
            unsafe { verifier.RequestVerificationForWindowAsync(window, &HSTRING::from(reason))? };
        Ok(finish(&prompt, started)?
            .map_or(Outcome::Declined, |result| verification_outcome(result.0)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Request {
        parse_request(args.iter().map(OsString::from))
    }

    #[test]
    fn only_a_verified_person_approves() {
        assert_eq!(verification_outcome(0), Outcome::Approved);
        for unavailable in 1..=3 {
            assert_eq!(verification_outcome(unavailable), Outcome::Unavailable);
        }
        for declined in [4, 5, 6, 7, -1, i32::MAX] {
            assert_eq!(verification_outcome(declined), Outcome::Declined);
        }
    }

    #[test]
    fn no_prompt_is_tried_where_windows_hello_is_missing() {
        assert_eq!(availability_outcome(0), None);
        for missing in [1, 2, 3, 5, -1] {
            assert_eq!(availability_outcome(missing), Some(Outcome::Unavailable));
        }
        assert_eq!(availability_outcome(4), Some(Outcome::Declined));
    }

    #[test]
    fn exit_codes_match_the_mac_helper() {
        assert_eq!(Outcome::Approved.exit_code(), 0);
        assert_eq!(Outcome::Declined.exit_code(), 1);
        assert_eq!(Outcome::Unavailable.exit_code(), 2);
    }

    #[test]
    fn the_request_is_exactly_one_reason() {
        assert_eq!(parse(&[]), Request::Other);
        assert_eq!(parse(&["--something-else", "x"]), Request::Other);
        assert_eq!(
            parse(&[HELPER_FLAG, "Confirm Cave’s project folder:\nC:\\cave"]),
            Request::Confirm("Confirm Cave’s project folder:\nC:\\cave".into())
        );
        assert_eq!(parse(&[HELPER_FLAG]), Request::Malformed);
        assert_eq!(parse(&[HELPER_FLAG, " "]), Request::Malformed);
        assert_eq!(parse(&[HELPER_FLAG, "a", "b"]), Request::Malformed);
        assert_eq!(
            parse(&[HELPER_FLAG, &"x".repeat(MAX_REASON_CHARS + 1)]),
            Request::Malformed
        );
    }
}
