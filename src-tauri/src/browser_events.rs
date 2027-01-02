use super::*;

/// Tell Cave's own view what a tab's page is called and where it is. A page
/// without a title says nothing, so the tab keeps the site's name.
pub(super) fn emit_title(
    app: &AppHandle,
    owner: &BrowserOwner,
    title: String,
    url: &Url,
    sequence: u64,
) {
    let Some(window) = app.get_window(&owner.window_label) else {
        return;
    };
    let _ = window.emit(
        "browser:title",
        BrowserTitleEvent {
            label: owner.client_label.clone(),
            title: title.trim().chars().take(512).collect(),
            url: url.to_string(),
            sequence,
        },
    );
}

pub(super) struct PendingUserNavigation {
    pub(super) sequence: u64,
    pub(super) target: String,
    pub(super) allow_query_change: bool,
    pub(super) started: Instant,
}

#[derive(Default)]
pub(super) struct BrowserEventTracker {
    pub(super) pending: Option<(u64, String)>,
    pub(super) pending_user_navigation: Option<PendingUserNavigation>,
    active_sequence: u64,
    active_url: Option<String>,
    active_completed: bool,
    /// The page on screen. While another one loads, that is still the old one.
    shown_url: Option<String>,
    pub(super) sequence_by_url: HashMap<String, u64>,
}

impl BrowserEventTracker {
    pub(super) fn normalized_url(raw: &str) -> String {
        Url::parse(raw)
            .map(|mut url| {
                url.set_fragment(None);
                url.to_string()
            })
            .unwrap_or_else(|_| raw.to_string())
    }

    pub(super) fn normalized_route(url: &Url) -> String {
        let mut url = url.clone();
        url.set_fragment(None);
        url.set_query(None);
        url.to_string()
    }

    pub(super) fn expect_navigation(&mut self, sequence: u64, url: &str) {
        let url = Self::normalized_url(url);
        self.pending = Some((sequence, url));
        self.pending_user_navigation = None;
    }

    pub(super) fn begin_user_navigation(&mut self, target: &Url, allow_query_change: bool) -> u64 {
        // A main-renderer navigation always wins a race with the old child
        // page. Otherwise a click on the page being replaced could consume
        // the newer generated navigation and mislabel its events.
        if self.pending.is_some() {
            return 0;
        }
        let target = Self::normalized_url(target.as_str());
        if let Some(pending) = self.pending_user_navigation.as_ref() {
            if pending.started.elapsed() <= USER_NAVIGATION_MARKER_TTL
                && pending.target == target
                && pending.allow_query_change == allow_query_change
            {
                return pending.sequence;
            }
        }
        let sequence = self.active_sequence.saturating_add(1).max(1);
        self.pending_user_navigation = Some(PendingUserNavigation {
            sequence,
            target,
            allow_query_change,
            started: Instant::now(),
        });
        sequence
    }

    pub(super) fn remember_sequence(&mut self, normalized: String, sequence: u64) {
        if !self.sequence_by_url.contains_key(&normalized)
            && self.sequence_by_url.len() >= MAX_TRACKED_BROWSER_URLS
        {
            let active = self
                .active_url
                .as_ref()
                .map(|url| (url.clone(), self.active_sequence));
            self.sequence_by_url.clear();
            if let Some((url, sequence)) = active {
                self.sequence_by_url.insert(url, sequence);
            }
        }
        self.sequence_by_url.insert(normalized, sequence);
    }

    pub(super) fn activate(&mut self, sequence: u64, normalized: String) -> u64 {
        self.active_sequence = sequence;
        self.active_url = Some(normalized.clone());
        self.active_completed = false;
        self.pending = None;
        self.pending_user_navigation = None;
        self.remember_sequence(normalized, sequence);
        sequence
    }

    pub(super) fn observe_navigation(&mut self, url: &Url) -> u64 {
        let normalized = Self::normalized_url(url.as_str());
        if let Some((sequence, expected)) = self.pending.as_ref() {
            if *expected == normalized {
                let sequence = *sequence;
                return self.activate(sequence, normalized);
            }
        }
        if let Some(pending) = self.pending_user_navigation.take() {
            if pending.started.elapsed() <= USER_NAVIGATION_MARKER_TTL {
                let target_matches = pending.target == normalized
                    || (pending.allow_query_change
                        && Url::parse(&pending.target).is_ok_and(|target| {
                            Self::normalized_route(&target) == Self::normalized_route(url)
                        }));
                if target_matches {
                    return self.activate(pending.sequence, normalized);
                }
                self.pending_user_navigation = Some(pending);
            }
        }
        if let Some(sequence) = self.sequence_by_url.get(&normalized).copied() {
            return sequence;
        }
        if self.pending.is_none() && self.active_sequence != 0 && !self.active_completed {
            self.remember_sequence(normalized, self.active_sequence);
            return self.active_sequence;
        }
        0
    }

    /// The page on screen changed. If neither Cave nor a known click asked for
    /// it, the page moved itself, for example with a script. That is a new
    /// generation, so the address follows it instead of showing the old one.
    fn start_page(&mut self, url: &Url) -> u64 {
        let normalized = Self::normalized_url(url.as_str());
        self.shown_url = Some(normalized.clone());
        let known = self.observe_navigation(url);
        if self.pending.is_some() {
            return known;
        }
        if known != 0 && known == self.active_sequence {
            // A redirect ends somewhere other than the address asked for.
            self.active_url = Some(normalized);
            return known;
        }
        self.activate(self.active_sequence.saturating_add(1), normalized)
    }

    /// While a page loads, the web view already names it although the old one is
    /// still on screen and running. The old one must not speak for it, or it
    /// could show itself under another site's address.
    fn is_from_page_on_screen(&self, url: &Url) -> bool {
        self.shown_url
            .as_deref()
            .and_then(|shown| Url::parse(shown).ok())
            .is_some_and(|shown| shown.origin() == url.origin())
    }

    /// A live page reported its title or a move within itself. The address is
    /// read from the web view, so it is always the one on screen.
    pub(super) fn sequence_for_report(&mut self, url: &Url) -> u64 {
        if !self.is_from_page_on_screen(url) {
            return 0;
        }
        let normalized = Self::normalized_url(url.as_str());
        let same_site = self
            .active_url
            .as_deref()
            .and_then(|active| Url::parse(active).ok())
            .is_some_and(|active| active.origin() == url.origin());
        if self.pending.is_none() && same_site {
            self.remember_sequence(normalized.clone(), self.active_sequence);
            self.active_url = Some(normalized.clone());
            self.shown_url = Some(normalized);
            return self.active_sequence;
        }
        self.sequence_by_url.get(&normalized).copied().unwrap_or(0)
    }

    /// A title changed. Around a load the web view can already name the next
    /// page, so only the page on screen counts.
    pub(super) fn sequence_for_title(&self, url: &Url) -> Option<u64> {
        let on_screen = self.active_url.as_deref() == Some(&Self::normalized_url(url.as_str()));
        (on_screen && self.pending.is_none() && self.is_from_page_on_screen(url))
            .then_some(self.active_sequence)
    }

    /// Cave's request was refused, so the page that was there stays current.
    pub(super) fn forget_pending(&mut self) {
        self.pending = None;
        if let Some(shown) = self.shown_url.clone() {
            self.remember_sequence(shown.clone(), self.active_sequence);
            self.active_url = Some(shown);
            self.active_completed = true;
        }
    }

    /// A page could not be opened. Returns the generation that asked for it.
    #[cfg(any(target_os = "macos", test))]
    pub(super) fn load_failed(&mut self, url: Option<&Url>) -> u64 {
        let asked = self.pending.as_ref().map(|(sequence, _)| *sequence);
        let sequence = asked
            .or_else(|| {
                self.sequence_by_url
                    .get(&Self::normalized_url(url?.as_str()))
                    .copied()
            })
            .unwrap_or(self.active_sequence);
        self.forget_pending();
        sequence
    }

    pub(super) fn sequence_for_event(&mut self, url: &Url, started: bool, finished: bool) -> u64 {
        let normalized = Self::normalized_url(url.as_str());
        // Only a NavigationStarting signal may claim a pending generation or
        // extend its redirect chain. A delayed Finished/title callback from a
        // previous visit to the same URL must remain on its old generation.
        let sequence = if started {
            self.start_page(url)
        } else {
            self.sequence_by_url.get(&normalized).copied().unwrap_or(0)
        };
        if finished && sequence != 0 && sequence == self.active_sequence {
            self.active_completed = true;
        }
        sequence
    }
}
