use std::time::{SystemTime, UNIX_EPOCH};

pub(super) fn unix_millis(time: SystemTime) -> u128 {
    time.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

pub(super) fn unix_millis_saturated(time: SystemTime) -> u64 {
    unix_millis(time).min(u128::from(u64::MAX)) as u64
}

pub(super) fn now_unix_ms() -> u64 {
    unix_millis_saturated(SystemTime::now())
}
