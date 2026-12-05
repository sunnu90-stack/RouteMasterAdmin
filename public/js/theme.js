// Applies the saved theme before the page draws (no flash). Dark green is
// the default; the ◐ button in the top bar switches.
(function () {
  var t = "dark";
  try { t = localStorage.getItem("rm-theme") || "dark"; } catch (e) { /* private mode */ }
  document.documentElement.setAttribute("data-theme", t === "light" ? "light" : "dark");
})();
