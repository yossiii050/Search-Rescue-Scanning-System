// Sets document direction from the active Keycloak locale so Hebrew renders RTL and English LTR
// without overriding Keycloak's FreeMarker templates (S4-03, Sprint 4 decision D5).
(function () {
  var lang = (document.documentElement.getAttribute('lang') || '').toLowerCase();
  var isRtl = lang === 'he' || lang.startsWith('he-') || lang === 'iw';
  document.documentElement.setAttribute('dir', isRtl ? 'rtl' : 'ltr');
})();
