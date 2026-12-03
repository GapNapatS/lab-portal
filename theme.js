// Theme choice before first paint, plus anti-framing (a meta CSP cannot send frame-ancestors, so the page refuses to live inside another page).
try { if (window.top !== window.self) { document.documentElement.hidden = true; window.top.location = window.self.location; } } catch (e) { document.documentElement.hidden = true; }
try { var t = localStorage.getItem('theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch (e) {}
