// boot.js — runs first (in <head>): shows the short branded splash once per visit, never on every page. CSS does the animation (see styles.css).
try { if (!sessionStorage.getItem("mt_splash")) { sessionStorage.setItem("mt_splash", "1"); document.documentElement.classList.add("splash"); } } catch (e) { /* private mode: no splash */ }
