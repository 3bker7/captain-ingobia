/* قاموس نصوص الواجهة الجديدة — مصدر واحد لكل نص ظاهر للمستخدم.
   أي نص جديد يدخل هنا أولًا بمفتاح يصف المعنى ومكان الظهور.
   فحص البناء: scripts/check-copy.mjs */
(function (root, factory) {
  const copy = factory();
  if (typeof module === 'object' && module.exports) module.exports = copy;
  root.INGOBIA_COPY = copy;
})(typeof self !== 'undefined' ? self : this, function () {
  return {
    'brand.name': 'انجوبيا',
    'brand.tagline': 'اطلب أي حاجة، وكابتن قريب يوصّلها.',
    'brand.logoAlt': 'علامة انجوبيا المؤقتة',
    'home.title': 'عايز إيه النهاردة؟',
    'home.subtitle': 'اختار خدمة واحدة ونبدأ.',
    'home.previewNote': 'دي الواجهة الجديدة للتجربة. النسخة الحالية لسه شغالة.',
    'service.ride.name': 'وصلني',
    'service.ride.sub': 'مشوار ليك',
    'service.buy.name': 'اشتريلي',
    'service.buy.sub': 'نجيبلك حاجة',
    'service.deliver.name': 'وصّل حاجة',
    'service.deliver.sub': 'حاجة من مكان لمكان',
    'action.install': 'ثبّت التطبيق',
    'action.installSub': 'يفتح أسرع من موبايلك',
    'action.installManual': 'افتح قائمة المتصفح واختر «تثبيت التطبيق».',
    'action.installDone': 'التطبيق مثبت على جهازك.',
    'action.captain': 'قدّم كابتن',
    'action.captainSub': 'ده طلب انضمام، مش تفعيل فوري.',
    'action.retry': 'جرّب تاني',
    'action.currentSite': 'افتح النسخة الحالية',
    'nav.home': 'الرئيسية',
    'nav.orders': 'طلباتي',
    'nav.account': 'حسابي',
    'nav.soon': 'لسه بنجهزها في الواجهة الجديدة.',
    'theme.toggle': 'بدّل الفاتح والغامق',
    'state.loading': 'جاري التحميل، يرجى الانتظار',
    'state.loadingHome': 'جاري التحميل، يرجى الانتظار — بنجهز الخدمات',
    'state.slow': 'بياخد وقت أكتر من العادي. لسه بنحاول.',
    'state.errorTitle': 'ما قدرناش نجهز الصفحة.',
    'state.errorSub': 'راجع النت وجرّب تاني.',
    'state.emptyTitle': 'مفيش حاجة هنا لسه.',
    'state.emptySub': 'أول حاجة هتظهر هنا بعد ما تبدأ.',
    'state.ready': 'الخدمات جاهزة. اختر واحدة.',
    'footer.note': 'الأجرة بتتفق عليها مع الكابتن قبل ما تبدأ.',
  };
});
