/**
 * منطق لوحة التحكم المستقلة (admin.html)
 * متزامن مع index.html محلياً (localStorage + IndexedDB) وسحابياً (Supabase + Cloudinary/R2 + Google OAuth)
 */
(function () {
  const CFG = window.APP_CONFIG || {};
  const PRAYER_ORDER = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
  const PRAYER_NAMES = { fajr: 'الفجر', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء' };
  const CATEGORY_LABELS = {
    audio_lectures: 'محاضرات صوتية',
    video_lectures: 'محاضرات فيديو',
    activity_videos: 'فيديو إلى نشاط',
    activity_photos: 'صور إلى نشاط'
  };

  const KEYS = {
    MEDIA: 'alfajir_media_v1',
    PRAYERS: 'alfajir_prayer_settings_v1',
    STAFF: 'alfajir_prayer_staff_v1',
    ADMINS: 'alfajir_admins_v1',
    USERS_COUNT: 'alfajir_device_registry_v1',
    THEME: 'alfajir_theme',
    SESSION: 'alfajir_current_admin_session'
  };

  let supabaseClient = null;
  let currentAdmin = null;
  let state = { media: [], prayerSettings: {}, staff: [], admins: [], usersCount: 1 };

  function escapeHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toast(msg) {
    const el = document.getElementById('adminToast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function uuid() {
    return (crypto && crypto.randomUUID) ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  }

  const LocalBlobDB = {
    open() {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open('alfajir_local_blobs', 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('files')) req.result.createObjectStore('files');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },
    async put(key, blob) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put(blob, key);
        tx.oncomplete = () => resolve(`idb://${key}`);
        tx.onerror = () => reject(tx.error);
      });
    }
  };

  function persistLocal() {
    localStorage.setItem(KEYS.MEDIA, JSON.stringify(state.media));
    localStorage.setItem(KEYS.PRAYERS, JSON.stringify(state.prayerSettings));
    localStorage.setItem(KEYS.STAFF, JSON.stringify(state.staff));
    localStorage.setItem(KEYS.ADMINS, JSON.stringify(state.admins));
  }

  async function loadData() {
    state.media = JSON.parse(localStorage.getItem(KEYS.MEDIA) || '[]');
    state.prayerSettings = JSON.parse(localStorage.getItem(KEYS.PRAYERS) || '{}');
    state.staff = JSON.parse(localStorage.getItem(KEYS.STAFF) || '[]');
    state.admins = JSON.parse(localStorage.getItem(KEYS.ADMINS) || 'null') || [{
      email: (CFG.superAdminEmail || 'yuseflrfanlahmar@gmail.com').toLowerCase(),
      name: 'المدير الرئيسي',
      role: 'super_admin',
      can_add: true, can_edit: true, can_delete: true, can_manage_prayers: true, can_manage_staff: true
    }];
    state.usersCount = (JSON.parse(localStorage.getItem(KEYS.USERS_COUNT) || '[]')).length || 1;

    PRAYER_ORDER.forEach((k) => {
      if (!state.prayerSettings[k]) {
        state.prayerSettings[k] = { prayer_key: k, adhan_offset_min: 0, adhan_fixed_time: '', iqamah_delay_min: 15, iqamah_fixed_time: '', muezzin_name: '', iqamah_caller_name: '' };
      }
    });

    if (supabaseClient) {
      try {
        const [{ data: m }, { data: p }, { data: st }, { data: ad }, { count }] = await Promise.all([
          supabaseClient.from('media_items').select('*').order('created_at', { ascending: false }),
          supabaseClient.from('prayer_settings').select('*'),
          supabaseClient.from('prayer_staff').select('*'),
          supabaseClient.from('app_admins').select('*'),
          supabaseClient.from('app_devices').select('*', { count: 'exact', head: true })
        ]);
        if (m) state.media = m;
        if (p) p.forEach((r) => { state.prayerSettings[r.prayer_key] = r; });
        if (st) state.staff = st;
        if (ad && ad.length) state.admins = ad;
        if (typeof count === 'number') state.usersCount = count;
      } catch (_) {}
    }
  }

  function findAdmin(email) {
    const clean = (email || '').trim().toLowerCase();
    if (!clean) return null;
    if (CFG.superAdminEmail && clean === CFG.superAdminEmail.trim().toLowerCase()) {
      return { email: clean, name: 'المدير الرئيسي', role: 'super_admin', can_add: true, can_edit: true, can_delete: true, can_manage_prayers: true, can_manage_staff: true };
    }
    return state.admins.find((a) => a.email.toLowerCase() === clean) || null;
  }

  async function verifyAdmin(email, displayName) {
    const errEl = document.getElementById('adminPageError');
    if (errEl) errEl.classList.add('hidden');
    await loadData();
    let rec = null;
    if (supabaseClient) {
      try {
        const { data } = await supabaseClient.from('app_admins').select('*').ilike('email', email).maybeSingle();
        if (data) rec = data;
      } catch (_) {}
    }
    if (!rec) rec = findAdmin(email);
    if (!rec) {
      currentAdmin = null;
      localStorage.removeItem(KEYS.SESSION);
      if (supabaseClient) try { await supabaseClient.auth.signOut(); } catch (_) {}
      document.getElementById('dashboardPanel').classList.add('hidden');
      document.getElementById('loginPanel').classList.remove('hidden');
      if (errEl) {
        errEl.textContent = `⛔ غير مسموح لك بالدخول (${email}) — لوحة التحكم تفتح فقط للمدير الرئيسي والمشرفين المضافين.`;
        errEl.classList.remove('hidden');
      }
      toast('❌ هذا البريد غير مسموح له بالدخول');
      return false;
    }
    currentAdmin = { ...rec, name: displayName || rec.name || rec.email };
    localStorage.setItem(KEYS.SESSION, JSON.stringify(currentAdmin));
    renderDashboard();
    toast(`✅ مرحباً ${currentAdmin.name}`);
    return true;
  }

  function renderDashboard() {
    document.getElementById('loginPanel').classList.add('hidden');
    document.getElementById('dashboardPanel').classList.remove('hidden');

    const isSuper = currentAdmin.role === 'super_admin';
    document.getElementById('welcomeAdminTitle').textContent = `مرحباً ${currentAdmin.name}`;
    document.getElementById('welcomeAdminMeta').textContent = `${currentAdmin.email} • ${isSuper ? 'المدير الرئيسي (كل الصلاحيات)' : 'مشرف معيّن'}`;
    document.getElementById('tabAdminsBtn').classList.toggle('hidden', !isSuper);
    document.getElementById('publishForm').classList.toggle('hidden', !(isSuper || currentAdmin.can_add || document.getElementById('editItemId').value));

    document.getElementById('stUsers').textContent = state.usersCount;
    document.getElementById('stAudio').textContent = state.media.filter((m) => m.category === 'audio_lectures').length;
    document.getElementById('stVideo').textContent = state.media.filter((m) => m.category === 'video_lectures' || m.category === 'activity_videos').length;
    document.getElementById('stPhotos').textContent = state.media.filter((m) => m.category === 'activity_photos').length;
    document.getElementById('stAdmins').textContent = state.admins.length;

    renderMediaTable();
    renderAdminsTable();
    renderPrayersEditor();
    renderStaffLists();
  }

  function renderMediaTable() {
    const q = (document.getElementById('filterMediaInput').value || '').trim().toLowerCase();
    const isSuper = currentAdmin.role === 'super_admin';
    const canEdit = isSuper || currentAdmin.can_edit;
    const canDel = isSuper || currentAdmin.can_delete;

    const list = state.media.filter((m) => !q || (m.title + ' ' + m.speaker).toLowerCase().includes(q));
    document.getElementById('publishedList').innerHTML = list.length ? list.map((m) => `
      <div class="audio-item">
        <div>
          <div class="item-title">${escapeHtml(m.title)}</div>
          <div class="item-meta">${CATEGORY_LABELS[m.category] || m.category} • ${escapeHtml(m.speaker)}</div>
        </div>
        <div class="item-actions">
          ${canEdit ? `<button class="btn btn-outline" type="button" onclick="window.AdminPortal.startEdit('${escapeHtml(m.id)}')">✏️ تعديل</button>` : ''}
          ${canDel ? `<button class="btn btn-danger" type="button" onclick="window.AdminPortal.deleteItem('${escapeHtml(m.id)}')">🗑️ حذف</button>` : ''}
        </div>
      </div>`).join('') : '<p class="item-meta">لا يوجد محتوى منشور حالياً.</p>';
  }

  async function uploadFile(file, category) {
    if (CFG.cloudinaryCloudName && CFG.cloudinaryUploadPreset) {
      const resourceType = category === 'activity_photos' ? 'image' : 'video';
      const fd = new FormData();
      fd.append('file', file);
      fd.append('upload_preset', CFG.cloudinaryUploadPreset);
      const res = await fetch(`https://api.cloudinary.com/v1_1/${CFG.cloudinaryCloudName}/${resourceType}/upload`, { method: 'POST', body: fd });
      const j = await res.json();
      if (j.secure_url) return j.secure_url;
    }
    if (supabaseClient && CFG.supabaseBucket) {
      const path = `${category}/${Date.now()}-${file.name.replace(/[^\w.\-]/g, '_')}`;
      const { error } = await supabaseClient.storage.from(CFG.supabaseBucket).upload(path, file);
      if (!error) {
        const { data } = supabaseClient.storage.from(CFG.supabaseBucket).getPublicUrl(path);
        if (data?.publicUrl) return data.publicUrl;
      }
    }
    if (CFG.r2UploadWorkerUrl) {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(CFG.r2UploadWorkerUrl, { method: 'POST', body: fd });
      const j = await res.json();
      if (j.url) return j.url;
    }
    return await LocalBlobDB.put(uuid(), file);
  }

  async function saveMedia(e) {
    e.preventDefault();
    const editId = document.getElementById('editItemId').value;
    const isSuper = currentAdmin.role === 'super_admin';
    if (!editId && !(isSuper || currentAdmin.can_add)) return toast('لا تملك صلاحية الإضافة');
    if (editId && !(isSuper || currentAdmin.can_edit)) return toast('لا تملك صلاحية التعديل');

    const category = document.getElementById('itemCategory').value;
    const title = document.getElementById('itemTitle').value.trim();
    const speaker = document.getElementById('itemSpeaker').value.trim();
    const fileEl = document.getElementById('itemFile');
    let fileUrl = document.getElementById('itemUrl').value.trim();

    if (fileEl.files && fileEl.files[0]) {
      toast('⏳ جاري رفع الملف...');
      fileUrl = await uploadFile(fileEl.files[0], category);
    }

    if (editId) {
      const idx = state.media.findIndex((m) => m.id === editId);
      if (idx !== -1) {
        state.media[idx] = { ...state.media[idx], category, title, speaker, file_url: fileUrl || state.media[idx].file_url };
        if (supabaseClient) await supabaseClient.from('media_items').update({ category, title, speaker, file_url: state.media[idx].file_url }).eq('id', editId);
      }
      toast('✅ تم حفظ التعديلات');
    } else {
      if (!fileUrl) return toast('اختر ملفاً من جهازك أو ضع رابطاً مباشراً');
      const row = {
        id: uuid(), category, title, speaker, description: '',
        file_url: fileUrl, thumbnail_url: category === 'activity_photos' ? fileUrl : '',
        duration: '', created_by: currentAdmin.email, created_at: new Date().toISOString()
      };
      state.media.unshift(row);
      if (supabaseClient) await supabaseClient.from('media_items').insert(row);
      toast('✅ تم النشر والحفظ بنجاح');
    }

    persistLocal();
    resetForm();
    renderDashboard();
  }

  function startEdit(id) {
    const m = state.media.find((x) => x.id === id);
    if (!m) return;
    document.getElementById('editItemId').value = m.id;
    document.getElementById('itemCategory').value = m.category;
    document.getElementById('itemTitle').value = m.title;
    document.getElementById('itemSpeaker').value = m.speaker || '';
    document.getElementById('itemUrl').value = m.file_url.startsWith('http') ? m.file_url : '';
    document.getElementById('formHeading').textContent = '✏️ تعديل المنشور المحدد';
    document.getElementById('submitMediaBtn').textContent = '💾 حفظ التعديل';
    document.getElementById('cancelEditBtn').classList.remove('hidden');
    document.getElementById('publishForm').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function resetForm() {
    document.getElementById('publishForm').reset();
    document.getElementById('editItemId').value = '';
    document.getElementById('formHeading').textContent = '➕ إرسال محتوى جديد (فيديو / صوت / صورة)';
    document.getElementById('submitMediaBtn').textContent = '💾 حفظ ونشر للجميع';
    document.getElementById('cancelEditBtn').classList.add('hidden');
    updateUploadAccept();
  }

  async function deleteItem(id) {
    if (!(currentAdmin.role === 'super_admin' || currentAdmin.can_delete)) return toast('لا تملك صلاحية الحذف');
    state.media = state.media.filter((m) => m.id !== id);
    if (supabaseClient) await supabaseClient.from('media_items').delete().eq('id', id);
    persistLocal();
    renderDashboard();
    toast('🗑️ تم الحذف نهائياً');
  }

  function renderAdminsTable() {
    document.getElementById('subAdminsList').innerHTML = state.admins.map((a) => `
      <div class="audio-item">
        <div>
          <div class="item-title">${escapeHtml(a.name || a.email)} (${escapeHtml(a.email)})</div>
          <div class="item-meta">${a.role === 'super_admin' ? 'المدير الرئيسي' : `صلاحيات: ${a.can_add ? 'إضافة ' : ''}${a.can_edit ? 'تعديل ' : ''}${a.can_delete ? 'حذف ' : ''}${a.can_manage_prayers ? 'مواقيت ' : ''}${a.can_manage_staff ? 'مؤذنين' : ''}`}</div>
        </div>
        ${a.role !== 'super_admin' ? `<button class="btn btn-danger" type="button" onclick="window.AdminPortal.removeAdmin('${escapeHtml(a.email)}')">حذف المشرف</button>` : ''}
      </div>`).join('');
  }

  async function addAdmin() {
    if (currentAdmin.role !== 'super_admin') return;
    const email = document.getElementById('subAdminEmail').value.trim().toLowerCase();
    const name = document.getElementById('subAdminName').value.trim() || 'مشرف';
    if (!email) return toast('أدخل بريد Google للمشرف');
    const rec = {
      email, name, role: 'admin',
      can_add: document.getElementById('pAdd').checked,
      can_edit: document.getElementById('pEdit').checked,
      can_delete: document.getElementById('pDelete').checked,
      can_manage_prayers: document.getElementById('pPrayers').checked,
      can_manage_staff: document.getElementById('pStaff').checked
    };
    state.admins = state.admins.filter((a) => a.email.toLowerCase() !== email);
    state.admins.push(rec);
    if (supabaseClient) await supabaseClient.from('app_admins').upsert(rec);
    document.getElementById('subAdminEmail').value = '';
    document.getElementById('subAdminName').value = '';
    persistLocal();
    renderDashboard();
    toast('✅ تمت إضافة المشرف');
  }

  async function removeAdmin(email) {
    if (currentAdmin.role !== 'super_admin') return;
    state.admins = state.admins.filter((a) => a.email.toLowerCase() !== email.toLowerCase());
    if (supabaseClient) await supabaseClient.from('app_admins').delete().ilike('email', email);
    persistLocal();
    renderDashboard();
    toast('تم حذف المشرف');
  }

  function renderPrayersEditor() {
    const canP = currentAdmin.role === 'super_admin' || currentAdmin.can_manage_prayers;
    const muezzins = state.staff.filter((s) => s.staff_type === 'muezzin');
    const iqamahs = state.staff.filter((s) => s.staff_type === 'iqamah');
    document.getElementById('prayersEditorList').innerHTML = PRAYER_ORDER.map((k) => {
      const cfg = state.prayerSettings[k] || {};
      return `
        <div style="background:var(--surface-alt);border:1px solid var(--border);border-radius:14px;padding:12px;">
          <strong style="color:var(--primary);display:block;margin-bottom:8px;">صلاة ${PRAYER_NAMES[k]}</strong>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px;">
            <div class="form-group"><label>تعديل الأذان (دقائق)</label><input type="number" class="form-control" id="ad-off-${k}" value="${cfg.adhan_offset_min || 0}" ${canP ? '' : 'disabled'} /></div>
            <div class="form-group"><label>وقت أذان ثابت</label><input type="time" class="form-control" id="ad-fix-${k}" value="${cfg.adhan_fixed_time || ''}" ${canP ? '' : 'disabled'} /></div>
            <div class="form-group"><label>الإقامة بعد الأذان (د)</label><input type="number" class="form-control" id="iq-del-${k}" value="${cfg.iqamah_delay_min || 15}" ${canP ? '' : 'disabled'} /></div>
            <div class="form-group"><label>وقت إقامة ثابت</label><input type="time" class="form-control" id="iq-fix-${k}" value="${cfg.iqamah_fixed_time || ''}" ${canP ? '' : 'disabled'} /></div>
            <div class="form-group"><label>المؤذن</label><select class="form-control" id="ad-muz-${k}" ${canP ? '' : 'disabled'}><option value="">-- اختر --</option>${muezzins.map((m) => `<option value="${escapeHtml(m.name)}" ${cfg.muezzin_name === m.name ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}</select></div>
            <div class="form-group"><label>المقيم</label><select class="form-control" id="iq-cal-${k}" ${canP ? '' : 'disabled'}><option value="">-- اختر --</option>${iqamahs.map((m) => `<option value="${escapeHtml(m.name)}" ${cfg.iqamah_caller_name === m.name ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}</select></div>
          </div>
          ${canP ? `<button class="btn btn-primary" type="button" onclick="window.AdminPortal.savePrayer('${k}')">حفظ توقيت ${PRAYER_NAMES[k]}</button>` : ''}
        </div>`;
    }).join('');
  }

  async function savePrayer(k) {
    const row = {
      prayer_key: k,
      adhan_offset_min: Number(document.getElementById(`ad-off-${k}`).value || 0),
      adhan_fixed_time: document.getElementById(`ad-fix-${k}`).value || '',
      iqamah_delay_min: Number(document.getElementById(`iq-del-${k}`).value || 15),
      iqamah_fixed_time: document.getElementById(`iq-fix-${k}`).value || '',
      muezzin_name: document.getElementById(`ad-muz-${k}`).value || '',
      iqamah_caller_name: document.getElementById(`iq-cal-${k}`).value || '',
      updated_at: new Date().toISOString()
    };
    state.prayerSettings[k] = row;
    if (supabaseClient) await supabaseClient.from('prayer_settings').upsert(row);
    persistLocal();
    toast(`✅ تم حفظ توقيت ${PRAYER_NAMES[k]}`);
  }

  function renderStaffLists() {
    const canS = currentAdmin.role === 'super_admin' || currentAdmin.can_manage_staff;
    const draw = (type, elId) => {
      document.getElementById(elId).innerHTML = state.staff.filter((s) => s.staff_type === type).map((s) => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px dashed var(--border);">
          <span>${escapeHtml(s.name)}</span>
          ${canS ? `<button class="btn btn-danger" style="padding:4px 9px;" type="button" onclick="window.AdminPortal.deleteStaff('${escapeHtml(s.id)}')">حذف</button>` : ''}
        </div>`).join('');
    };
    draw('muezzin', 'muezzinItems');
    draw('iqamah', 'iqamahItems');
  }

  async function addStaff(type) {
    if (!(currentAdmin.role === 'super_admin' || currentAdmin.can_manage_staff)) return toast('لا تملك الصلاحية');
    const inp = document.getElementById(type === 'muezzin' ? 'muezzinInput' : 'iqamahInput');
    const name = inp.value.trim();
    if (!name) return;
    const row = { id: uuid(), staff_type: type, name };
    state.staff.push(row);
    inp.value = '';
    if (supabaseClient) await supabaseClient.from('prayer_staff').insert(row);
    persistLocal();
    renderStaffLists();
    renderPrayersEditor();
    toast('✅ تمت الإضافة');
  }

  async function deleteStaff(id) {
    state.staff = state.staff.filter((s) => s.id !== id);
    if (supabaseClient) await supabaseClient.from('prayer_staff').delete().eq('id', id);
    persistLocal();
    renderStaffLists();
    renderPrayersEditor();
  }

  function switchTab(tab) {
    document.querySelectorAll('.admin-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    ['publish', 'admins', 'prayers', 'staff'].forEach((t) => {
      document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== tab);
    });
  }

  function updateUploadAccept() {
    const c = document.getElementById('itemCategory').value;
    const el = document.getElementById('itemFile');
    const lb = document.getElementById('fileInputLabel');
    if (c === 'audio_lectures') {
      el.accept = 'audio/*';
      lb.textContent = 'رفع ملف صوتي من الموسيقى / الملفات';
    } else if (c === 'activity_photos') {
      el.accept = 'image/*';
      lb.textContent = 'رفع صورة من المعرض / اللابتوب';
    } else {
      el.accept = 'video/*';
      lb.textContent = 'رفع فيديو من المعرض / اللابتوب';
    }
  }

  window.AdminPortal = {
    switchTab,
    updateUploadAccept,
    saveMedia,
    startEdit,
    resetForm,
    deleteItem,
    addAdmin,
    removeAdmin,
    savePrayer,
    addStaff,
    deleteStaff,
    loginWithEmailDemo: () => verifyAdmin(document.getElementById('loginEmailInput').value, ''),
    signInSupabaseGoogle: async () => {
      if (!supabaseClient) return;
      await supabaseClient.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.href } });
    },
    logout: async () => {
      currentAdmin = null;
      localStorage.removeItem(KEYS.SESSION);
      if (supabaseClient) try { await supabaseClient.auth.signOut(); } catch (_) {}
      document.getElementById('dashboardPanel').classList.add('hidden');
      document.getElementById('loginPanel').classList.remove('hidden');
      toast('تم تسجيل الخروج');
    }
  };

  document.addEventListener('DOMContentLoaded', async () => {
    if (localStorage.getItem(KEYS.THEME) === 'dark') document.body.classList.add('dark');
    document.getElementById('adminThemeBtn').addEventListener('click', () => {
      document.body.classList.toggle('dark');
      localStorage.setItem(KEYS.THEME, document.body.classList.contains('dark') ? 'dark' : 'light');
    });

    if (CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase?.createClient) {
      supabaseClient = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
      document.getElementById('supabaseGoogleBox').classList.remove('hidden');
    }

    document.getElementById('localTestLoginBox').classList.toggle('hidden', !CFG.allowLocalDemoAdminLogin);

    if (CFG.googleClientId && window.google?.accounts?.id) {
      window.google.accounts.id.initialize({
        client_id: CFG.googleClientId,
        callback: async (res) => {
          try {
            if (supabaseClient) await supabaseClient.auth.signInWithIdToken({ provider: 'google', token: res.credential });
            const p = JSON.parse(atob(res.credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
            await verifyAdmin(p.email, p.name);
          } catch (_) { toast('تعذر تسجيل الدخول عبر Google'); }
        }
      });
      window.google.accounts.id.renderButton(document.getElementById('googleSignInDiv'), { theme: 'outline', size: 'large', text: 'signin_with', locale: 'ar' });
    }

    await loadData();
    if (supabaseClient) {
      const { data } = await supabaseClient.auth.getSession();
      if (data?.session?.user?.email) {
        await verifyAdmin(data.session.user.email, data.session.user.user_metadata?.full_name);
        return;
      }
    }
    const saved = JSON.parse(localStorage.getItem(KEYS.SESSION) || 'null');
    if (saved?.email) await verifyAdmin(saved.email, saved.name);
  });
})();
