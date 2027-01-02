//! Who may use the pipe, read from its access list.

const ACCESS_ALLOWED: u8 = 0;
/// The well-known "owner rights" account, S-1-3-4: whoever owns the object.
const OWNER_RIGHTS: [u8; 12] = [1, 1, 0, 0, 0, 0, 0, 3, 4, 0, 0, 0];
const GENERIC_ALL: u32 = 0x1000_0000;
const FILE_ALL_ACCESS: u32 = 0x001f_01ff;

/// True when one access entry gives full control to the pipe's owner.
///
/// An entry is a type, flags, a two-byte size, a four-byte mask, then the
/// account it is for.
pub fn is_owner_only_entry(entry: &[u8]) -> bool {
    let Some((&[kind, flags, s0, s1, m0, m1, m2, m3], account)) = entry.split_first_chunk::<8>()
    else {
        return false;
    };
    let mask = u32::from_le_bytes([m0, m1, m2, m3]);
    kind == ACCESS_ALLOWED
        && flags == 0
        && usize::from(u16::from_le_bytes([s0, s1])) == entry.len()
        && matches!(mask, GENERIC_ALL | FILE_ALL_ACCESS)
        && account == OWNER_RIGHTS
}

#[cfg(test)]
mod tests {
    use super::is_owner_only_entry;

    const OWNER_RIGHTS: [u8; 12] = [1, 1, 0, 0, 0, 0, 0, 3, 4, 0, 0, 0];
    const EVERYONE: [u8; 12] = [1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0];
    const FULL: u32 = 0x001f_01ff;

    fn entry(kind: u8, flags: u8, mask: u32, sid: &[u8]) -> Vec<u8> {
        let size = (8 + sid.len()) as u16;
        let mut bytes = vec![kind, flags];
        bytes.extend(size.to_le_bytes());
        bytes.extend(mask.to_le_bytes());
        bytes.extend(sid);
        bytes
    }

    #[test]
    fn accepts_the_entry_coven_sets() {
        assert!(is_owner_only_entry(&entry(0, 0, FULL, &OWNER_RIGHTS)));
        // The same right before Windows has mapped it to files.
        assert!(is_owner_only_entry(&entry(
            0,
            0,
            0x1000_0000,
            &OWNER_RIGHTS
        )));
    }

    #[test]
    fn refuses_anyone_else() {
        assert!(!is_owner_only_entry(&entry(0, 0, FULL, &EVERYONE)));
    }

    #[test]
    fn refuses_other_kinds_of_entry() {
        assert!(
            !is_owner_only_entry(&entry(1, 0, FULL, &OWNER_RIGHTS)),
            "deny"
        );
        assert!(
            !is_owner_only_entry(&entry(0, 0x10, FULL, &OWNER_RIGHTS)),
            "inherited"
        );
        assert!(
            !is_owner_only_entry(&entry(0, 0, 0x0012_0089, &OWNER_RIGHTS)),
            "read only"
        );
    }

    #[test]
    fn refuses_a_malformed_entry() {
        let good = entry(0, 0, FULL, &OWNER_RIGHTS);
        for end in 0..good.len() {
            assert!(!is_owner_only_entry(&good[..end]), "cut at {end}");
        }
        let mut long = good.clone();
        long.extend([0; 4]);
        assert!(!is_owner_only_entry(&long));
        let mut wrong_size = good;
        wrong_size[2] = 16;
        assert!(!is_owner_only_entry(&wrong_size));
    }
}
