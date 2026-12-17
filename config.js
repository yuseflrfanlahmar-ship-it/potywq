/**
 * إعدادات التطبيق ومفاتيح الـ API
 * تطبيق: حلقات مسجد الفجير - سيئون - حي القرن
 *
 * ملاحظة: يعمل التطبيق افتراضياً بوضع التشغيل الكامل التجريبي (Demo/Local Sync)
 * وبمجرد وضع مفاتيحك المجانية أدناه يعمل بالتخزين السحابي والمزامنة الحية لجميع الأجهزة.
 */
window.APP_CONFIG = {
  appName: 'حلقات مسجد الفجير - سيئون - حي القرن',
  city: 'Seiyun',
  country: 'Yemen',

  // 1. بريد المدير الرئيسي (Google Account) - يفتح له لوحة التحكم الكاملة تلقائياً
  superAdminEmail: 'yuseflrfanlahmar@gmail.com',

  // 2. مفتاح تسجيل الدخول عبر جوجل (Google Identity Services)
  // احصل عليه مجاناً من: https://console.cloud.google.com
  googleClientId: '',

  // 3. إعدادات Supabase (قاعدة البيانات + حسابات المشرفين + عداد المستخدمين + التخزين)
  // احصل عليه مجاناً من: https://supabase.com -> Project Settings -> API
  supabaseUrl: '',
  supabaseAnonKey: '',
  supabaseBucket: 'alfajir-media',

  // 4. إعدادات Cloudinary (اختياري - تخزين مجاني 25 جيجا للفيديو والصور والصوتيات)
  // احصل عليه مجاناً من: https://cloudinary.com -> Settings -> Upload -> Unsigned Preset
  cloudinaryCloudName: '',
  cloudinaryUploadPreset: '',

  // 5. رابط Cloudflare R2 Worker (اختياري - إذا أنشأت Worker للرفع على R2)
  r2UploadWorkerUrl: '',

  // 6. مفتاح التفعيل التلقائي لوضع المعاينة المحلية عند عدم ربط مفاتيح Google بعد
  // اجعله false في الإنتاج بعد ربط Google Client ID و Supabase
  allowLocalDemoAdminLogin: true
};
