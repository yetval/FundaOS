// Before anything is drawn, or a light window would open dark. The rest is in src/lib/theme.ts.
if (localStorage.getItem("fundaos.theme") === "light") document.documentElement.classList.remove("dark");
