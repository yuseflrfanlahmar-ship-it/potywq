-- =====================================================================
-- قاعدة بيانات تطبيق: حلقات مسجد الفجير - سيئون - حي القرن (Supabase)
-- انسخ هذا الكود وشغله مرة واحدة في Supabase -> SQL Editor
-- =====================================================================

-- 1. جدول المشرفين والمدير الرئيسي
CREATE TABLE IF NOT EXISTS public.app_admins (
  email TEXT PRIMARY KEY,
  name TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('super_admin', 'admin')),
  can_add BOOLEAN NOT NULL DEFAULT true,
  can_edit BOOLEAN NOT NULL DEFAULT true,
  can_delete BOOLEAN NOT NULL DEFAULT true,
  can_manage_prayers BOOLEAN NOT NULL DEFAULT false,
  can_manage_staff BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- أضف بريد المدير الرئيسي هنا (استبدل البريد ببريدك في جوجل):
INSERT INTO public.app_admins (email, name, role, can_add, can_edit, can_delete, can_manage_prayers, can_manage_staff)
VALUES ('yuseflrfanlahmar@gmail.com', 'المدير الرئيسي', 'super_admin', true, true, true, true, true)
ON CONFLICT (email) DO NOTHING;

-- 2. جدول المحتوى الدائم (صوتيات، محاضرات فيديو، فيديو نشاط، صور نشاط)
CREATE TABLE IF NOT EXISTS public.media_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL CHECK (category IN ('audio_lectures', 'video_lectures', 'activity_videos', 'activity_photos')),
  title TEXT NOT NULL,
  speaker TEXT DEFAULT '',
  description TEXT DEFAULT '',
  file_url TEXT NOT NULL,
  thumbnail_url TEXT DEFAULT '',
  duration TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. جدول إعدادات الأذان والإقامة للصلوات الخمس
CREATE TABLE IF NOT EXISTS public.prayer_settings (
  prayer_key TEXT PRIMARY KEY CHECK (prayer_key IN ('fajr', 'dhuhr', 'asr', 'maghrib', 'isha')),
  adhan_offset_min INTEGER NOT NULL DEFAULT 0,
  adhan_fixed_time TEXT DEFAULT '',
  iqamah_delay_min INTEGER NOT NULL DEFAULT 15,
  iqamah_fixed_time TEXT DEFAULT '',
  muezzin_name TEXT DEFAULT '',
  iqamah_caller_name TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.prayer_settings (prayer_key, adhan_offset_min, iqamah_delay_min, muezzin_name, iqamah_caller_name)
VALUES
  ('fajr', 0, 20, 'المؤذن المناوب', 'المقيم المناوب'),
  ('dhuhr', 0, 15, 'المؤذن المناوب', 'المقيم المناوب'),
  ('asr', 0, 15, 'المؤذن المناوب', 'المقيم المناوب'),
  ('maghrib', 0, 10, 'المؤذن المناوب', 'المقيم المناوب'),
  ('isha', 0, 15, 'المؤذن المناوب', 'المقيم المناوب')
ON CONFLICT (prayer_key) DO NOTHING;

-- 4. جدول المؤذنين والمقيمين
CREATE TABLE IF NOT EXISTS public.prayer_staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_type TEXT NOT NULL CHECK (staff_type IN ('muezzin', 'iqamah')),
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. جدول إحصائيات مستخدمي/أجهزة التطبيق (بدون بيانات شخصية)
CREATE TABLE IF NOT EXISTS public.app_devices (
  device_id TEXT PRIMARY KEY,
  platform TEXT DEFAULT 'web',
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =====================================================================
-- تفعيل أمان الصفوف (Row Level Security)
-- =====================================================================
ALTER TABLE public.app_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_devices ENABLE ROW LEVEL SECURITY;

-- دالة مساعدة للتحقق من وجود المستخدم في قائمة المشرفين
CREATE OR REPLACE FUNCTION public.is_app_admin()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_admins
    WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$ LANGUAGE sql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_admins
    WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      AND role = 'super_admin'
  );
$$ LANGUAGE sql SECURITY DEFINER;

-- الجميع يشاهد المحتوى والمواقيت والمؤذنين
CREATE POLICY "Public read media" ON public.media_items FOR SELECT USING (true);
CREATE POLICY "Public read prayers" ON public.prayer_settings FOR SELECT USING (true);
CREATE POLICY "Public read staff" ON public.prayer_staff FOR SELECT USING (true);

-- تسجيل الأجهزة المجهولة لحساب عدد المستخدمين
CREATE POLICY "Public insert devices" ON public.app_devices FOR INSERT WITH CHECK (true);
CREATE POLICY "Public update devices" ON public.app_devices FOR UPDATE USING (true);
CREATE POLICY "Admins read devices" ON public.app_devices FOR SELECT USING (public.is_app_admin());

-- قراءة المشرف لملفه الشخصي، والمدير الرئيسي يدير كل المشرفين
CREATE POLICY "Admin read self or super" ON public.app_admins
  FOR SELECT USING (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) OR public.is_super_admin());
CREATE POLICY "Super admin manage admins" ON public.app_admins
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

-- صلاحيات إدارة المحتوى والمواقيت للمدير والمشرفين
CREATE POLICY "Admins insert media" ON public.media_items
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM public.app_admins WHERE lower(email) = lower(auth.jwt() ->> 'email') AND (role = 'super_admin' OR can_add = true))
  );
CREATE POLICY "Admins update media" ON public.media_items
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.app_admins WHERE lower(email) = lower(auth.jwt() ->> 'email') AND (role = 'super_admin' OR can_edit = true))
  );
CREATE POLICY "Admins delete media" ON public.media_items
  FOR DELETE USING (
    EXISTS (SELECT 1 FROM public.app_admins WHERE lower(email) = lower(auth.jwt() ->> 'email') AND (role = 'super_admin' OR can_delete = true))
  );

CREATE POLICY "Admins manage prayers" ON public.prayer_settings
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.app_admins WHERE lower(email) = lower(auth.jwt() ->> 'email') AND (role = 'super_admin' OR can_manage_prayers = true))
  );

CREATE POLICY "Admins manage staff" ON public.prayer_staff
  FOR ALL USING (
    EXISTS (SELECT 1 FROM public.app_admins WHERE lower(email) = lower(auth.jwt() ->> 'email') AND (role = 'super_admin' OR can_manage_staff = true))
  );

-- =====================================================================
-- إنشاء حاوية التخزين السحابي المجانية (Supabase Storage Bucket)
-- =====================================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('alfajir-media', 'alfajir-media', true)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Public view bucket media" ON storage.objects
  FOR SELECT USING (bucket_id = 'alfajir-media');

CREATE POLICY "Admins upload bucket media" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'alfajir-media' AND public.is_app_admin());

CREATE POLICY "Admins delete bucket media" ON storage.objects
  FOR DELETE USING (bucket_id = 'alfajir-media' AND public.is_app_admin());
