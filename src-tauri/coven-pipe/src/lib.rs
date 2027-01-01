//! Opens Coven's Windows pipe for Cave's server, and only if this account owns
//! it (#7256). The rules match the ones Coven's own client uses.

pub mod access;

#[cfg(windows)]
pub mod account;
#[cfg(windows)]
mod node;
#[cfg(windows)]
pub mod pipe;
#[cfg(windows)]
pub mod program;
