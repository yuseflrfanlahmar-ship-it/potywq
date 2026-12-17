/**
 * التطبيق الرئيسي: حلقات مسجد الفجير - سيئون - حي القرن
 * يدعم: العرض للعامة، العد التنازلي للأذان والإقامة، جدول الجعيدي لسيئون،
 * التقويم الهجري والميلادي، التحميل للجهاز، ولوحة التحكم المخفية بصلاحيات Google و Supabase.
 */
(function () {
  const CFG = window.APP_CONFIG || {};
  const PRAYER_NAMES = {
    fajr: 'الفجر',
    dhuhr: 'الظهر',
    asr: 'العصر',
    maghrib: 'المغرب',
    isha: 'العشاء'
  };
  const PRAYER_ORDER = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
  const CATEGORY_LABELS = {
    audio_lectures: 'محاضرات صوتية',
    video_lectures: 'محاضرات فيديو',
    activity_videos: 'فيديو إلى نشاط',
    activity_photos: 'صور إلى نشاط'
  };

  const STORAGE_KEYS = {
    MEDIA: 'alfajir_media_v1',
    PRAYERS: 'alfajir_prayer_settings_v1',
    STAFF: 'alfajir_prayer_staff_v1',
    ADMINS: 'alfajir_admins_v1',
    USERS_COUNT: 'alfajir_device_registry_v1',
    DEVICE_ID: 'alfajir_this_device_id',
    THEME: 'alfajir_theme',
    CURRENT_ADMIN: 'alfajir_current_admin_session'
  };

  let supabaseClient = null;
  let deferredInstallPrompt = null;
  let soundAlertsEnabled = false;
  let lastAlertKey = '';
  let currentCalDate = new Date();
  let currentAdmin = null;
  let state = {
    media: [],
    prayerSettings: {},
    staff: [],
    admins: [],
    usersCount: 1
  };

  /* ======================= أدوات مساعدة عامة ======================= */
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    const el = document.getElementById('toastBox');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function uuid() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2);
  }

  /* ======================= قاعدة IndexedDB للملفات المحلية ======================= */
  const LocalBlobDB = {
    dbPromise: null,
    open() {
      if (this.dbPromise) return this.dbPromise;
      this.dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('alfajir_local_blobs', 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('files')) {
            req.result.createObjectStore('files');
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return this.dbPromise;
    },
    async put(key, blob) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put(blob, key);
        tx.oncomplete = () => resolve(`idb://${key}`);
        tx.onerror = () => reject(tx.error);
      });
    },
    async getUrl(idbUrl) {
      const key = idbUrl.replace('idb://', '');
      const db = await this.open();
      return new Promise((resolve) => {
        const tx = db.transaction('files', 'readonly');
        const req = tx.objectStore('files').get(key);
        req.onsuccess = () => {
          if (req.result) resolve(URL.createObjectURL(req.result));
          else resolve('');
        };
        req.onerror = () => resolve('');
      });
    }
  };

  async function resolvePlayableUrl(url) {
    if (!url) return '';
    if (url.startsWith('idb://')) {
      return await LocalBlobDB.getUrl(url);
    }
    return url;
  }

  /* ======================= توليد محتوى تجريبي حقيقي وقابل للتشغيل والتحميل ======================= */
  function createSampleWavUrl(freq = 440, seconds = 3) {
    const sampleRate = 22050;
    const numSamples = sampleRate * seconds;
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);
    function writeStr(offset, s) {
      for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
    }
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);
    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      const env = Math.sin((Math.PI * t) / seconds);
      const val = Math.sin(2 * Math.PI * freq * t) * 0.25 * env;
      view.setInt16(44 + i * 2, val * 32767, true);
    }
    return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
  }

  function createSampleSvgPoster(title, subtitle, bg1 = '#0F5132', bg2 = '#19774B') {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bg1}"/>
          <stop offset="100%" stop-color="${bg2}"/>
        </linearGradient>
      </defs>
      <rect width="800" height="500" fill="url(#g)"/>
      <circle cx="400" cy="180" r="78" fill="rgba(201,162,39,0.22)" stroke="#C9A227" stroke-width="4"/>
      <path d="M400 120c-26 22-45 45-45 72v44h90v-44c0-27-19-50-45-72z" fill="#C9A227"/>
      <text x="400" y="320" text-anchor="middle" fill="#FFFFFF" font-family="Cairo, Arial, sans-serif" font-size="30" font-weight="bold">${escapeHtml(title)}</text>
      <text x="400" y="370" text-anchor="middle" fill="#F6E7B4" font-family="Cairo, Arial, sans-serif" font-size="22">${escapeHtml(subtitle)}</text>
      <text x="400" y="435" text-anchor="middle" fill="rgba(255,255,255,0.75)" font-family="Cairo, Arial, sans-serif" font-size="18">حلقات مسجد الفجير - سيئون - حي القرن</text>
    </svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  async function createSampleVideoBlobUrl(title, subtitle) {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      return null;
    }
    const stream = canvas.captureStream(24);
    const chunks = [];
    const mime = MediaRecorder.isTypeSupported('video/webm') ? 'video/webm' : '';
    const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

    return new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: mime || 'video/webm' });
        resolve(URL.createObjectURL(blob));
      };
      recorder.start();
      let frame = 0;
      const timer = setInterval(() => {
        frame++;
        const grad = ctx.createLinearGradient(0, 0, 640, 360);
        grad.addColorStop(0, '#0b3d26');
        grad.addColorStop(1, '#19774b');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 640, 360);

        ctx.fillStyle = 'rgba(201, 162, 39, 0.25)';
        ctx.beginPath();
        ctx.arc(320, 125, 48 + Math.sin(frame / 6) * 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 26px Cairo, Arial';
        ctx.textAlign = 'center';
        ctx.fillText(title, 320, 225);

        ctx.fillStyle = '#f6e7b4';
        ctx.font = '18px Cairo, Arial';
        ctx.fillText(subtitle, 320, 265);

        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        ctx.font = '14px Cairo, Arial';
        ctx.fillText('حلقات مسجد الفجير - سيئون - حي القرن', 320, 315);

        if (frame >= 48) {
          clearInterval(timer);
          recorder.stop();
        }
      }, 42);
    });
  }

  function getDefaultSampleData() {
    return {
      media: [
        {
          id: 'sample-aud-1',
          category: 'audio_lectures',
          title: 'تفسير سورة الفجر وأحكام التجويد',
          speaker: 'الشيخ/ محاضرة حلقات الفجير - سيئون',
          description: 'درس صوتي تعريفي في أحكام التلاوة وفضائل الذكر.',
          file_url: 'demo://audio/440',
          thumbnail_url: '',
          duration: '18:24',
          created_at: '2026-12-01T10:00:00Z'
        },
        {
          id: 'sample-aud-2',
          category: 'audio_lectures',
          title: 'موعظة في فضل حلقات القرآن الكريم',
          speaker: 'مسجد الفجير - حي القرن',
          description: 'كلمة توجيهية لطلاب الحلقات وأولياء الأمور.',
          file_url: 'demo://audio/523',
          thumbnail_url: '',
          duration: '12:40',
          created_at: '2026-12-05T16:30:00Z'
        },
        {
          id: 'sample-vid-1',
          category: 'video_lectures',
          title: 'شرح أركان الصلاة والخشوع فيها',
          speaker: 'الدرس الأسبوعي - مسجد الفجير',
          description: 'محاضرة مرئية تطبيقية من جامع الفجير بسيئون.',
          file_url: 'demo://video/شرح أركان الصلاة',
          thumbnail_url: createSampleSvgPoster('شرح أركان الصلاة', 'محاضرة مرئية - مسجد الفجير'),
          duration: '24:15',
          created_at: '2026-12-07T18:00:00Z'
        },
        {
          id: 'sample-act-vid-1',
          category: 'activity_videos',
          title: 'حفل تكريم حفظة أجزاء من القرآن الكريم',
          speaker: 'نشاط حلقات حي القرن - سيئون',
          description: 'لقطات من الحفل التكريمي السنوي لطلاب الحلقات.',
          file_url: 'demo://video/حفل تكريم الحفاظ',
          thumbnail_url: createSampleSvgPoster('حفل تكريم طلاب الحلقات', 'فيديو نشاط - حي القرن', '#145337', '#8f6b10'),
          duration: '06:50',
          created_at: '2026-12-10T19:00:00Z'
        },
        {
          id: 'sample-pic-1',
          category: 'activity_photos',
          title: 'جانب من حلقة التلاوة المسائية بمسجد الفجير',
          speaker: 'مسجد الفجير - سيئون - حي القرن',
          description: 'توثيق حلقات التحفيظ بعد صلاة العصر.',
          file_url: createSampleSvgPoster('حلقة التلاوة المسائية', 'سيئون - حي القرن'),
          thumbnail_url: '',
          duration: '',
          created_at: '2026-12-11T15:30:00Z'
        },
        {
          id: 'sample-pic-2',
          category: 'activity_photos',
          title: 'توزيع الجوائز التشجيعية للمتميزين',
          speaker: 'إدارة حلقات مسجد الفجير',
          description: 'تكريم المتفوقين في المراجعة والحفظ.',
          file_url: createSampleSvgPoster('تكريم الطلاب المتميزين', 'حلقات مسجد الفجير', '#0d472c', '#9e7818'),
          thumbnail_url: '',
          duration: '',
          created_at: '2026-12-12T17:00:00Z'
        }
      ],
      prayerSettings: {
        fajr: { prayer_key: 'fajr', adhan_offset_min: 0, adhan_fixed_time: '', iqamah_delay_min: 20, iqamah_fixed_time: '', muezzin_name: 'المؤذن المناوب', iqamah_caller_name: 'المقيم المناوب' },
        dhuhr: { prayer_key: 'dhuhr', adhan_offset_min: 0, adhan_fixed_time: '', iqamah_delay_min: 15, iqamah_fixed_time: '', muezzin_name: 'المؤذن المناوب', iqamah_caller_name: 'المقيم المناوب' },
        asr: { prayer_key: 'asr', adhan_offset_min: 0, adhan_fixed_time: '', iqamah_delay_min: 15, iqamah_fixed_time: '', muezzin_name: 'المؤذن المناوب', iqamah_caller_name: 'المقيم المناوب' },
        maghrib: { prayer_key: 'maghrib', adhan_offset_min: 0, adhan_fixed_time: '', iqamah_delay_min: 10, iqamah_fixed_time: '', muezzin_name: 'المؤذن المناوب', iqamah_caller_name: 'المقيم المناوب' },
        isha: { prayer_key: 'isha', adhan_offset_min: 0, adhan_fixed_time: '', iqamah_delay_min: 15, iqamah_fixed_time: '', muezzin_name: 'المؤذن المناوب', iqamah_caller_name: 'المقيم المناوب' }
      },
      staff: [
        { id: 'st-1', staff_type: 'muezzin', name: 'المؤذن المناوب' },
        { id: 'st-2', staff_type: 'iqamah', name: 'المقيم المناوب' }
      ],
      admins: [
        {
          email: (CFG.superAdminEmail || 'yuseflrfanlahmar@gmail.com').toLowerCase(),
          name: 'المدير الرئيسي',
          role: 'super_admin',
          can_add: true,
          can_edit: true,
          can_delete: true,
          can_manage_prayers: true,
          can_manage_staff: true
        }
      ]
    };
  }

  /* ======================= تهيئة البيانات والمزامنة السحابية ======================= */
  function initSupabase() {
    if (CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase && window.supabase.createClient) {
      supabaseClient = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
    }
  }

  async function registerDevice() {
    let deviceId = localStorage.getItem(STORAGE_KEYS.DEVICE_ID);
    if (!deviceId) {
      deviceId = uuid();
      localStorage.setItem(STORAGE_KEYS.DEVICE_ID, deviceId);
    }
    const platform = /Android|iPhone|iPad/i.test(navigator.userAgent) ? 'mobile' : 'desktop';

    const localReg = JSON.parse(localStorage.getItem(STORAGE_KEYS.USERS_COUNT) || '[]');
    if (!localReg.includes(deviceId)) {
      localReg.push(deviceId);
      localStorage.setItem(STORAGE_KEYS.USERS_COUNT, JSON.stringify(localReg));
    }
    state.usersCount = localReg.length;

    if (supabaseClient) {
      try {
        await supabaseClient.from('app_devices').upsert({
          device_id: deviceId,
          platform,
          last_seen: new Date().toISOString()
        });
      } catch (_) {}
    }
  }

  async function loadAllData() {
    const defaults = getDefaultSampleData();

    // تحميل محلي مبدئي
    state.media = JSON.parse(localStorage.getItem(STORAGE_KEYS.MEDIA) || 'null') || defaults.media;
    state.prayerSettings = JSON.parse(localStorage.getItem(STORAGE_KEYS.PRAYERS) || 'null') || defaults.prayerSettings;
    state.staff = JSON.parse(localStorage.getItem(STORAGE_KEYS.STAFF) || 'null') || defaults.staff;
    state.admins = JSON.parse(localStorage.getItem(STORAGE_KEYS.ADMINS) || 'null') || defaults.admins;

    // إذا تم ربط Supabase، نجلب البيانات الحية من السحابة
    if (supabaseClient) {
      try {
        const [{ data: mediaRows }, { data: prayerRows }, { data: staffRows }] = await Promise.all([
          supabaseClient.from('media_items').select('*').order('created_at', { ascending: false }),
          supabaseClient.from('prayer_settings').select('*'),
          supabaseClient.from('prayer_staff').select('*').order('created_at', { ascending: true })
        ]);
        if (mediaRows && mediaRows.length) state.media = mediaRows;
        if (prayerRows && prayerRows.length) {
          prayerRows.forEach((row) => { state.prayerSettings[row.prayer_key] = row; });
        }
        if (staffRows) state.staff = staffRows;
      } catch (_) {}
    }

    updateHomeBadges();
    renderMedia();
    renderPrayersPage();
    updateLiveBar();
  }

  function persistLocal() {
    localStorage.setItem(STORAGE_KEYS.MEDIA, JSON.stringify(state.media));
    localStorage.setItem(STORAGE_KEYS.PRAYERS, JSON.stringify(state.prayerSettings));
    localStorage.setItem(STORAGE_KEYS.STAFF, JSON.stringify(state.staff));
    localStorage.setItem(STORAGE_KEYS.ADMINS, JSON.stringify(state.admins));
  }

  /* ======================= حساب مواقيت الأذان والإقامة لسيئون ======================= */
  function getTodayPrayerTimes(targetDate = new Date()) {
    const base = window.SeiyunJaidi.computeSeiyunJaidiMinutes(targetDate);
    const result = {};
    PRAYER_ORDER.forEach((key) => {
      const cfg = state.prayerSettings[key] || { adhan_offset_min: 0, iqamah_delay_min: 15 };
      let adhanMin = base[key] + Number(cfg.adhan_offset_min || 0);
      if (cfg.adhan_fixed_time) {
        const fixed = window.SeiyunJaidi.parseTimeToMinutes(cfg.adhan_fixed_time);
        if (fixed !== null) adhanMin = fixed;
      }
      let iqamahMin = adhanMin + Number(cfg.iqamah_delay_min || 15);
      if (cfg.iqamah_fixed_time) {
        const fixedIq = window.SeiyunJaidi.parseTimeToMinutes(cfg.iqamah_fixed_time);
        if (fixedIq !== null) iqamahMin = fixedIq;
      }
      result[key] = {
        key,
        name: PRAYER_NAMES[key],
        adhanMin,
        iqamahMin,
        adhanStr: window.SeiyunJaidi.formatMinutesTo12Ar(adhanMin),
        iqamahStr: window.SeiyunJaidi.formatMinutesTo12Ar(iqamahMin),
        muezzin: cfg.muezzin_name || 'غير محدد',
        iqamahCaller: cfg.iqamah_caller_name || 'غير محدد'
      };
    });
    return result;
  }

  function formatCountdown(diffSeconds) {
    const s = Math.max(0, Math.floor(diffSeconds));
    const hh = String(Math.floor(s / 3600)).padStart(2, '0');
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  function updateLiveBar() {
    const now = new Date();
    const hijriFmt = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    }).format(now);
    const gregFmt = new Intl.DateTimeFormat('ar-YE', {
      day: 'numeric', month: 'long', year: 'numeric'
    }).format(now);
    const star = window.SeiyunJaidi.getHadramiStarLabel(now);

    document.getElementById('liveHijriDate').textContent = hijriFmt;
    document.getElementById('liveGregAndStar').textContent = `${gregFmt} • سيئون (${star})`;

    const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    const today = getTodayPrayerTimes(now);

    let nextAdhan = null;
    let nextIqamah = null;

    for (const key of PRAYER_ORDER) {
      const p = today[key];
      const adhanSec = p.adhanMin * 60;
      const iqamahSec = p.iqamahMin * 60;
      if (!nextAdhan && adhanSec > nowSec) {
        nextAdhan = { ...p, diff: adhanSec - nowSec };
      }
      if (!nextIqamah && iqamahSec > nowSec) {
        nextIqamah = { ...p, diff: iqamahSec - nowSec };
      }
      // تنبيه تلقائي عند حلول الوقت
      const todayKey = `${now.toDateString()}-${key}`;
      if (Math.abs(nowSec - adhanSec) <= 1 && lastAlertKey !== `${todayKey}-adhan`) {
        lastAlertKey = `${todayKey}-adhan`;
        triggerPrayerAlert('adhan', p.name);
      }
      if (Math.abs(nowSec - iqamahSec) <= 1 && lastAlertKey !== `${todayKey}-iqamah`) {
        lastAlertKey = `${todayKey}-iqamah`;
        triggerPrayerAlert('iqamah', p.name);
      }
    }

    if (!nextAdhan) {
      const tomorrow = new Date(now.getTime() + 86400000);
      const tFajr = getTodayPrayerTimes(tomorrow).fajr;
      nextAdhan = { ...tFajr, diff: 86400 - nowSec + tFajr.adhanMin * 60 };
    }
    if (!nextIqamah) {
      const tomorrow = new Date(now.getTime() + 86400000);
      const tFajr = getTodayPrayerTimes(tomorrow).fajr;
      nextIqamah = { ...tFajr, diff: 86400 - nowSec + tFajr.iqamahMin * 60 };
    }

    document.getElementById('nextAdhanLabel').textContent = `${nextAdhan.name} (${nextAdhan.adhanStr})`;
    document.getElementById('nextAdhanTimer').textContent = formatCountdown(nextAdhan.diff);

    document.getElementById('nextIqamahLabel').textContent = `${nextIqamah.name} (${nextIqamah.iqamahStr})`;
    document.getElementById('nextIqamahTimer').textContent = formatCountdown(nextIqamah.diff);
  }

  function playGentleChime(type) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const notes = type === 'adhan' ? [440, 523.25, 659.25, 587.33] : [587.33, 783.99];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.28);
        gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + idx * 0.28 + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.28 + 0.55);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + idx * 0.28);
        osc.stop(ctx.currentTime + idx * 0.28 + 0.6);
      });
    } catch (_) {}
  }

  function triggerPrayerAlert(type, prayerName) {
    const label = type === 'adhan' ? `حان الآن موعد أذان ${prayerName} بتوقيت سيئون` : `أقيمت الآن صلاة ${prayerName}`;
    showToast(`🕌 ${label}`);
    if (soundAlertsEnabled) {
      playGentleChime(type);
    }
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification('حلقات مسجد الفجير - سيئون', { body: label });
      } catch (_) {}
    }
  }

  /* ======================= التنقل بين الصفحات ======================= */
  function navigate(view) {
    const views = ['home', 'audio', 'video', 'activity-video', 'activity-photo', 'calendar', 'prayers'];
    views.forEach((v) => {
      const el = document.getElementById(`view-${v}`);
      if (el) el.classList.toggle('hidden', v !== view);
    });
    if (view === 'calendar') renderCalendar();
    if (view === 'prayers') renderPrayersPage();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function updateHomeBadges() {
    document.getElementById('badge-audio').textContent = state.media.filter((m) => m.category === 'audio_lectures').length;
    document.getElementById('badge-video').textContent = state.media.filter((m) => m.category === 'video_lectures').length;
    document.getElementById('badge-activity-video').textContent = state.media.filter((m) => m.category === 'activity_videos').length;
    document.getElementById('badge-activity-photo').textContent = state.media.filter((m) => m.category === 'activity_photos').length;
  }

  /* ======================= عرض المحتوى والتحميل للمعرض والموسيقى ======================= */
  async function downloadMediaItem(itemId) {
    const item = state.media.find((m) => m.id === itemId);
    if (!item) return;

    showToast('جاري تجهيز الملف للتحميل إلى جهازك...');
    let href = item.file_url;
    let ext = 'bin';

    if (href.startsWith('demo://audio/')) {
      const freq = Number(href.split('/').pop()) || 440;
      href = createSampleWavUrl(freq, 4);
      ext = 'wav';
    } else if (href.startsWith('demo://video/')) {
      const videoUrl = await createSampleVideoBlobUrl(item.title, item.speaker);
      if (videoUrl) {
        href = videoUrl;
        ext = 'webm';
      } else {
        href = item.thumbnail_url || createSampleSvgPoster(item.title, item.speaker);
        ext = 'svg';
      }
    } else if (href.startsWith('idb://')) {
      href = await resolvePlayableUrl(href);
      ext = item.category === 'audio_lectures' ? 'mp3' : item.category === 'activity_photos' ? 'jpg' : 'mp4';
    } else if (href.startsWith('data:image/svg')) {
      ext = 'svg';
    } else {
      ext = item.category === 'audio_lectures' ? 'mp3' : item.category === 'activity_photos' ? 'jpg' : 'mp4';
    }

    const safeName = (item.title || 'alfajir-media').replace(/[^\w\u0600-\u06FF\- ]+/g, '_') + '.' + ext;
    const a = document.createElement('a');
    a.href = href;
    a.download = safeName;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    a.remove();

    const destLabel = item.category === 'audio_lectures' ? 'ملفات الصوت والموسيقى' : 'معرض الصور والفيديو / التنزيلات';
    showToast(`✅ تم إرسال الملف للحفظ في ${destLabel}`);
  }

  async function playAudio(itemId) {
    const item = state.media.find((m) => m.id === itemId);
    if (!item) return;

    let src = item.file_url;
    if (src.startsWith('demo://audio/')) {
      src = createSampleWavUrl(Number(src.split('/').pop()) || 440, 5);
    } else {
      src = await resolvePlayableUrl(src);
    }

    document.getElementById('playerTitle').textContent = item.title;
    document.getElementById('playerSpeaker').textContent = item.speaker || 'حلقات مسجد الفجير';
    const audioEl = document.getElementById('mainAudioElement');
    audioEl.src = src;
    audioEl.play().catch(() => {});
    document.getElementById('stickyAudioBar').classList.remove('hidden');
  }

  async function previewVideo(itemId) {
    const item = state.media.find((m) => m.id === itemId);
    if (!item) return;

    document.getElementById('previewModalTitle').textContent = item.title;
    const body = document.getElementById('previewModalBody');
    body.innerHTML = '<p style="text-align:center;padding:20px;">جاري تحضير الفيديو...</p>';
    document.getElementById('mediaPreviewModal').classList.remove('hidden');

    let src = item.file_url;
    if (src.startsWith('demo://video/')) {
      src = await createSampleVideoBlobUrl(item.title, item.speaker || 'مسجد الفجير');
    } else {
      src = await resolvePlayableUrl(src);
    }

    if (src) {
      body.innerHTML = `
        <video controls autoplay style="width:100%;border-radius:14px;max-height:65vh;background:#000;" src="${escapeHtml(src)}"></video>
        <p style="margin-top:10px;color:var(--text-muted);">${escapeHtml(item.description || item.speaker || '')}</p>
        <div style="margin-top:10px;">
          <button class="btn btn-primary" type="button" onclick="window.App.downloadMediaItem('${escapeHtml(item.id)}')">⬇️ تحميل وحفظ في المعرض</button>
        </div>`;
    } else {
      const poster = item.thumbnail_url || createSampleSvgPoster(item.title, item.speaker);
      body.innerHTML = `<img src="${poster}" alt="${escapeHtml(item.title)}" style="width:100%;border-radius:14px;" />`;
    }
  }

  async function previewPhoto(itemId) {
    const item = state.media.find((m) => m.id === itemId);
    if (!item) return;

    const src = await resolvePlayableUrl(item.file_url);
    document.getElementById('previewModalTitle').textContent = item.title;
    document.getElementById('previewModalBody').innerHTML = `
      <img src="${escapeHtml(src)}" alt="${escapeHtml(item.title)}" style="width:100%;max-height:70vh;object-fit:contain;border-radius:14px;background:var(--surface-alt);" />
      <p style="margin-top:10px;color:var(--text-muted);">${escapeHtml(item.speaker || '')}</p>
      <div style="margin-top:10px;">
        <button class="btn btn-primary" type="button" onclick="window.App.downloadMediaItem('${escapeHtml(item.id)}')">⬇️ تحميل وحفظ في المعرض</button>
      </div>`;
    document.getElementById('mediaPreviewModal').classList.remove('hidden');
  }

  function renderMedia() {
    const qAudio = (document.getElementById('search-audio')?.value || '').trim().toLowerCase();
    const qVideo = (document.getElementById('search-video')?.value || '').trim().toLowerCase();
    const qActVid = (document.getElementById('search-activity-video')?.value || '').trim().toLowerCase();
    const qActPic = (document.getElementById('search-activity-photo')?.value || '').trim().toLowerCase();

    const filterBy = (cat, q) => state.media.filter((m) =>
      m.category === cat && (!q || (m.title + ' ' + m.speaker + ' ' + m.description).toLowerCase().includes(q))
    );

    // 1. الصوتيات
    const audios = filterBy('audio_lectures', qAudio);
    document.getElementById('list-audio').innerHTML = audios.length
      ? audios.map((m) => `
        <div class="audio-item">
          <div class="audio-info">
            <div class="audio-thumb">🎧</div>
            <div>
              <div class="item-title">${escapeHtml(m.title)}</div>
              <div class="item-meta">${escapeHtml(m.speaker)} ${m.duration ? '• ' + escapeHtml(m.duration) : ''}</div>
            </div>
          </div>
          <div class="item-actions">
            <button class="btn btn-primary" type="button" onclick="window.App.playAudio('${escapeHtml(m.id)}')">▶ استماع</button>
            <button class="btn btn-outline" type="button" onclick="window.App.downloadMediaItem('${escapeHtml(m.id)}')">⬇ تحميل للموسيقى</button>
          </div>
        </div>`).join('')
      : '<p class="item-meta">لا توجد محاضرات صوتية مطابقة.</p>';

    // 2. محاضرات الفيديو + 3. فيديو الأنشطة
    const renderVideoList = (items, containerId) => {
      document.getElementById(containerId).innerHTML = items.length
        ? items.map((m) => {
          const poster = m.thumbnail_url || createSampleSvgPoster(m.title, m.speaker);
          return `
            <article class="video-card">
              <div class="video-poster" onclick="window.App.previewVideo('${escapeHtml(m.id)}')">
                <img src="${poster}" alt="${escapeHtml(m.title)}" />
                <div class="play-overlay">▶</div>
                ${m.duration ? `<span class="duration-tag">${escapeHtml(m.duration)}</span>` : ''}
              </div>
              <div class="video-body">
                <div class="item-title">${escapeHtml(m.title)}</div>
                <div class="item-meta">${escapeHtml(m.speaker)}</div>
                <div class="item-actions" style="margin-top:auto;">
                  <button class="btn btn-primary" type="button" onclick="window.App.previewVideo('${escapeHtml(m.id)}')">▶ مشاهدة</button>
                  <button class="btn btn-outline" type="button" onclick="window.App.downloadMediaItem('${escapeHtml(m.id)}')">⬇ حفظ بالمعرض</button>
                </div>
              </div>
            </article>`;
        }).join('')
        : '<p class="item-meta">لا توجد فيديوهات متاحة حالياً.</p>';
    };

    renderVideoList(filterBy('video_lectures', qVideo), 'list-video');
    renderVideoList(filterBy('activity_videos', qActVid), 'list-activity-video');

    // 4. صور الأنشطة
    const photos = filterBy('activity_photos', qActPic);
    const photoGrid = document.getElementById('list-activity-photo');
    photoGrid.innerHTML = photos.length
      ? photos.map((m) => `
        <article class="photo-card">
          <div class="photo-frame" onclick="window.App.previewPhoto('${escapeHtml(m.id)}')">
            <img data-idb-src="${escapeHtml(m.file_url)}" src="${m.file_url.startsWith('idb://') ? createSampleSvgPoster(m.title, 'جاري التحميل...') : escapeHtml(m.file_url)}" alt="${escapeHtml(m.title)}" />
          </div>
          <div class="photo-footer">
            <div style="overflow:hidden;">
              <div class="item-title" style="font-size:0.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(m.title)}</div>
              <div class="item-meta">${escapeHtml(m.speaker)}</div>
            </div>
            <button class="btn btn-outline" type="button" onclick="window.App.downloadMediaItem('${escapeHtml(m.id)}')">⬇</button>
          </div>
        </article>`).join('')
      : '<p class="item-meta">لا توجد صور متاحة حالياً.</p>';

    // حل الروابط المخزنة محلياً في IndexedDB للصور
    photoGrid.querySelectorAll('img[data-idb-src^="idb://"]').forEach(async (img) => {
      const resolved = await resolvePlayableUrl(img.getAttribute('data-idb-src'));
      if (resolved) img.src = resolved;
    });
  }

  /* ======================= صفحة المواقيت والتقويم ======================= */
  function renderPrayersPage() {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const times = getTodayPrayerTimes(now);
    const nextKey = PRAYER_ORDER.find((k) => times[k].adhanMin > nowMin) || 'fajr';

    const sunriseMin = window.SeiyunJaidi.computeSeiyunJaidiMinutes(now).sunrise;
    const sunriseCard = `
      <div class="prayer-card">
        <div class="prayer-name">🌅 الشروق (سيئون)</div>
        <div class="prayer-time-row"><span>وقت الشروق</span><strong>${window.SeiyunJaidi.formatMinutesTo12Ar(sunriseMin)}</strong></div>
        <div class="item-meta">توقيت جدول الجعيدي الفلكي</div>
      </div>`;

    const cards = PRAYER_ORDER.map((k) => {
      const p = times[k];
      const isNext = k === nextKey;
      return `
        <div class="prayer-card ${isNext ? 'active-next' : ''}">
          <div class="prayer-name">🕌 ${p.name} ${isNext ? '• القادمة' : ''}</div>
          <div class="prayer-time-row"><span>وقت الأذان</span><strong>${p.adhanStr}</strong></div>
          <div class="prayer-time-row"><span>المؤذن</span><span>${escapeHtml(p.muezzin)}</span></div>
          <div class="prayer-time-row"><span>وقت الإقامة</span><strong>${p.iqamahStr}</strong></div>
          <div class="prayer-time-row" style="border:none;"><span>المقيم</span><span>${escapeHtml(p.iqamahCaller)}</span></div>
        </div>`;
    }).join('');

    document.getElementById('prayerCardsGrid').innerHTML = cards + sunriseCard;
  }

  function renderCalendar() {
    const y = currentCalDate.getFullYear();
    const m = currentCalDate.getMonth();
    const firstDay = new Date(y, m, 1);
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const startWeekday = firstDay.getDay();

    const gregMonthTitle = new Intl.DateTimeFormat('ar-YE', { month: 'long', year: 'numeric' }).format(firstDay);
    const hijriStart = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', { month: 'long', year: 'numeric' }).format(firstDay);
    const hijriEnd = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', { month: 'long', year: 'numeric' }).format(new Date(y, m, daysInMonth));

    document.getElementById('calMonthTitle').textContent = gregMonthTitle;
    document.getElementById('calHijriMonthSubtitle').textContent = hijriStart === hijriEnd ? hijriStart : `${hijriStart} / ${hijriEnd}`;

    const todayStr = new Date().toDateString();
    let html = '';
    for (let i = 0; i < startWeekday; i++) {
      html += '<div></div>';
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(y, m, d);
      const isToday = dt.toDateString() === todayStr;
      const hijriParts = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', { day: 'numeric', month: 'short' }).format(dt);
      html += `
        <div class="cal-day ${isToday ? 'today' : ''}" onclick="window.App.showDayTimings(${y}, ${m}, ${d})">
          <span class="cal-greg">${d}</span>
          <span class="cal-hijri">${hijriParts}</span>
        </div>`;
    }
    document.getElementById('calendarGrid').innerHTML = html;
    showDayTimings(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  }

  function showDayTimings(y, m, d) {
    const dt = new Date(y, m, d);
    const times = getTodayPrayerTimes(dt);
    const hFull = new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dt);
    const gFull = new Intl.DateTimeFormat('ar-YE', { day: 'numeric', month: 'long', year: 'numeric' }).format(dt);
    document.getElementById('calendarDayPrayers').innerHTML = `
      <div style="font-weight:800;margin-bottom:8px;color:var(--primary);">مواقيت سيئون ليوم ${hFull} (${gFull}):</div>
      <div style="display:flex;flex-wrap:wrap;gap:12px;">
        ${PRAYER_ORDER.map((k) => `<span class="btn btn-outline">${times[k].name}: أذان ${times[k].adhanStr} • إقامة ${times[k].iqamahStr}</span>`).join('')}
      </div>`;
  }

  /* ======================= البوابة المخفية والصلاحيات (Google / Supabase) ======================= */
  function setupSecretAdminTriggers() {
    // 1. الضغط المطول (2.5 ثانية) على شعار واسم المسجد
    const brand = document.getElementById('brandSecretTrigger');
    let pressTimer = null;
    const startPress = () => {
      pressTimer = setTimeout(() => openAdminModal(), 2400);
    };
    const cancelPress = () => clearTimeout(pressTimer);
    brand.addEventListener('pointerdown', startPress);
    brand.addEventListener('pointerup', cancelPress);
    brand.addEventListener('pointerleave', cancelPress);

    // 2. 5 نقرات متتالية على التذييل
    let clicks = 0;
    let clickReset = null;
    document.getElementById('appFooterSecret').addEventListener('click', () => {
      clicks++;
      clearTimeout(clickReset);
      clickReset = setTimeout(() => { clicks = 0; }, 1600);
      if (clicks >= 5) {
        clicks = 0;
        openAdminModal();
      }
    });

    // 3. أو عبر الرابط المباشر #admin-login
    const checkHash = () => {
      if (location.hash === '#admin-login' || new URLSearchParams(location.search).get('portal') === 'admin') {
        setTimeout(() => openAdminModal(), 200);
      }
    };
    checkHash();
    window.addEventListener('hashchange', checkHash);
  }

  function findAdminByEmail(email) {
    if (!email) return null;
    const clean = email.trim().toLowerCase();
    if (CFG.superAdminEmail && clean === CFG.superAdminEmail.trim().toLowerCase()) {
      return {
        email: clean,
        name: 'المدير الرئيسي',
        role: 'super_admin',
        can_add: true,
        can_edit: true,
        can_delete: true,
        can_manage_prayers: true,
        can_manage_staff: true
      };
    }
    return state.admins.find((a) => a.email.toLowerCase() === clean) || null;
  }

  async function verifyAndSetAdmin(email, displayName) {
    const errBox = document.getElementById('adminLoginError');
    if (errBox) errBox.classList.add('hidden');

    let adminRecord = null;
    if (supabaseClient) {
      try {
        const { data } = await supabaseClient.from('app_admins').select('*').ilike('email', email).maybeSingle();
        if (data) adminRecord = data;
      } catch (_) {}
    }
    if (!adminRecord) {
      adminRecord = findAdminByEmail(email);
    }

    if (!adminRecord) {
      currentAdmin = null;
      localStorage.removeItem(STORAGE_KEYS.CURRENT_ADMIN);
      if (supabaseClient) {
        try { await supabaseClient.auth.signOut(); } catch (_) {}
      }
      document.getElementById('adminDashboardView').classList.add('hidden');
      document.getElementById('adminLoginView').classList.remove('hidden');
      if (errBox) {
        errBox.textContent = `⛔ غير مسموح لك بالدخول (${email}) — لوحة التحكم تفتح فقط للمدير الرئيسي والمشرفين المضافين.`;
        errBox.classList.remove('hidden');
      }
      showToast('❌ هذا الحساب غير مسموح له بفتح لوحة التحكم');
      return false;
    }

    currentAdmin = { ...adminRecord, name: displayName || adminRecord.name || adminRecord.email };
    localStorage.setItem(STORAGE_KEYS.CURRENT_ADMIN, JSON.stringify(currentAdmin));
    await refreshAdminStatsAndList();
    renderAdminDashboard();
    showToast(`مرحباً ${currentAdmin.name} — تم فتح لوحة التحكم`);
    return true;
  }

  async function refreshAdminStatsAndList() {
    if (supabaseClient) {
      try {
        const [{ count }, { data: adminRows }] = await Promise.all([
          supabaseClient.from('app_devices').select('*', { count: 'exact', head: true }),
          supabaseClient.from('app_admins').select('*')
        ]);
        if (typeof count === 'number') state.usersCount = count;
        if (adminRows && adminRows.length) state.admins = adminRows;
      } catch (_) {}
    }
  }

  async function openAdminModal() {
    document.getElementById('adminModal').classList.remove('hidden');
    const errBox = document.getElementById('adminLoginError');
    if (errBox) errBox.classList.add('hidden');

    // إظهار أزرار تسجيل الدخول المناسبة
    document.getElementById('supabaseOAuthBox').classList.toggle('hidden', !supabaseClient);
    document.getElementById('demoAdminLoginBox').classList.toggle('hidden', !CFG.allowLocalDemoAdminLogin);

    if (CFG.googleClientId && window.google && window.google.accounts && window.google.accounts.id) {
      const container = document.getElementById('googleBtnContainer');
      container.innerHTML = '';
      window.google.accounts.id.initialize({
        client_id: CFG.googleClientId,
        callback: async (response) => {
          try {
            if (supabaseClient) {
              await supabaseClient.auth.signInWithIdToken({
                provider: 'google',
                token: response.credential
              });
            }
            const payload = JSON.parse(atob(response.credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
            await verifyAndSetAdmin(payload.email, payload.name);
          } catch (_) {
            showToast('تعذر قراءة بيانات حساب Google');
          }
        }
      });
      window.google.accounts.id.renderButton(container, { theme: 'outline', size: 'large', text: 'signin_with', locale: 'ar' });
    }

    // إعادة التحقق من الصلاحية قبل فتح اللوحة
    if (currentAdmin && currentAdmin.email) {
      await verifyAndSetAdmin(currentAdmin.email, currentAdmin.name);
    } else {
      document.getElementById('adminLoginView').classList.remove('hidden');
      document.getElementById('adminDashboardView').classList.add('hidden');
    }
  }

  async function signInWithSupabaseGoogle() {
    if (!supabaseClient) return;
    await supabaseClient.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.href.split('#')[0] + '#admin-login' }
    });
  }

  async function demoLogin() {
    const email = document.getElementById('demoLoginEmail').value.trim();
    if (!email) return showToast('أدخل بريد Google أولاً');
    await verifyAndSetAdmin(email, '');
  }

  async function logoutAdmin() {
    currentAdmin = null;
    localStorage.removeItem(STORAGE_KEYS.CURRENT_ADMIN);
    if (supabaseClient) {
      try { await supabaseClient.auth.signOut(); } catch (_) {}
    }
    document.getElementById('adminDashboardView').classList.add('hidden');
    document.getElementById('adminLoginView').classList.remove('hidden');
    showToast('تم تسجيل الخروج');
  }

  function renderAdminDashboard() {
    if (!currentAdmin) return;
    document.getElementById('adminLoginView').classList.add('hidden');
    document.getElementById('adminDashboardView').classList.remove('hidden');

    const isSuper = currentAdmin.role === 'super_admin';
    document.getElementById('loggedAdminName').textContent = currentAdmin.name || currentAdmin.email;
    document.getElementById('loggedAdminRole').textContent = isSuper ? '(المدير الرئيسي)' : '(مشرف معيّن)';
    document.getElementById('statUsersCount').textContent = state.usersCount;
    document.getElementById('statTotalMedia').textContent = state.media.length;
    document.getElementById('statAdminsCount').textContent = state.admins.length;

    // إظهار تبويب إدارة المشرفين للمدير الرئيسي فقط
    document.getElementById('tabBtnAdmins').classList.toggle('hidden', !isSuper);
    document.getElementById('mediaForm').classList.toggle('hidden', !(isSuper || currentAdmin.can_add || document.getElementById('editMediaId').value));

    renderAdminMediaList();
    renderAdminPrayersForm();
    renderAdminStaffLists();
    renderAdminsList();
  }

  function renderAdminMediaList() {
    const isSuper = currentAdmin.role === 'super_admin';
    const canEdit = isSuper || currentAdmin.can_edit;
    const canDel = isSuper || currentAdmin.can_delete;

    document.getElementById('adminMediaList').innerHTML = state.media.map((m) => `
      <div class="audio-item" style="padding:10px 12px;">
        <div>
          <div class="item-title" style="font-size:0.92rem;">${escapeHtml(m.title)}</div>
          <div class="item-meta">${CATEGORY_LABELS[m.category] || m.category} • ${escapeHtml(m.speaker)}</div>
        </div>
        <div class="item-actions">
          ${canEdit ? `<button class="btn btn-outline" type="button" onclick="window.App.startEditMedia('${escapeHtml(m.id)}')">✏️ تعديل</button>` : ''}
          ${canDel ? `<button class="btn btn-danger" type="button" onclick="window.App.deleteMediaItem('${escapeHtml(m.id)}')">🗑️ حذف</button>` : ''}
        </div>
      </div>`).join('');
  }

  async function uploadFileToCloudOrLocal(file, category) {
    // 1. Cloudinary Unsigned Upload (مجاني 25 جيجا)
    if (CFG.cloudinaryCloudName && CFG.cloudinaryUploadPreset) {
      const resourceType = category === 'activity_photos' ? 'image' : 'video'; // Cloudinary يعالج الصوت داخل video
      const fd = new FormData();
      fd.append('file', file);
      fd.append('upload_preset', CFG.cloudinaryUploadPreset);
      const res = await fetch(`https://api.cloudinary.com/v1_1/${CFG.cloudinaryCloudName}/${resourceType}/upload`, {
        method: 'POST',
        body: fd
      });
      const json = await res.json();
      if (json.secure_url) return json.secure_url;
    }

    // 2. Supabase Storage
    if (supabaseClient && CFG.supabaseBucket) {
      const path = `${category}/${Date.now()}-${file.name.replace(/[^\w.\-]/g, '_')}`;
      const { error } = await supabaseClient.storage.from(CFG.supabaseBucket).upload(path, file);
      if (!error) {
        const { data } = supabaseClient.storage.from(CFG.supabaseBucket).getPublicUrl(path);
        if (data && data.publicUrl) return data.publicUrl;
      }
    }

    // 3. Cloudflare R2 Worker (إن وجد)
    if (CFG.r2UploadWorkerUrl) {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(CFG.r2UploadWorkerUrl, { method: 'POST', body: fd });
      const json = await res.json();
      if (json.url) return json.url;
    }

    // 4. الحفظ الدائم المحلي في IndexedDB للمعاينة بدون سحابة
    return await LocalBlobDB.put(uuid(), file);
  }

  async function saveMediaItem(e) {
    e.preventDefault();
    const editId = document.getElementById('editMediaId').value;
    const isSuper = currentAdmin.role === 'super_admin';
    if (!editId && !(isSuper || currentAdmin.can_add)) return showToast('لا تملك صلاحية الإضافة');
    if (editId && !(isSuper || currentAdmin.can_edit)) return showToast('لا تملك صلاحية التعديل');

    const category = document.getElementById('mediaCategory').value;
    const title = document.getElementById('mediaTitle').value.trim();
    const speaker = document.getElementById('mediaSpeaker').value.trim();
    const fileInput = document.getElementById('mediaFileInput');
    const directUrl = document.getElementById('mediaDirectUrl').value.trim();

    let fileUrl = directUrl;
    if (fileInput.files && fileInput.files[0]) {
      showToast('⏳ جاري رفع الملف وحفظه...');
      fileUrl = await uploadFileToCloudOrLocal(fileInput.files[0], category);
    }

    if (editId) {
      const idx = state.media.findIndex((m) => m.id === editId);
      if (idx !== -1) {
        state.media[idx] = {
          ...state.media[idx],
          category,
          title,
          speaker,
          file_url: fileUrl || state.media[idx].file_url
        };
        if (supabaseClient) {
          await supabaseClient.from('media_items').update({
            category, title, speaker, file_url: state.media[idx].file_url
          }).eq('id', editId);
        }
      }
      showToast('✅ تم تعديل المنشور بنجاح');
    } else {
      if (!fileUrl) return showToast('اختر ملفاً من المعرض/الموسيقى أو ضع رابطاً مباشراً');
      const newItem = {
        id: uuid(),
        category,
        title,
        speaker,
        description: '',
        file_url: fileUrl,
        thumbnail_url: category === 'activity_photos' ? fileUrl : createSampleSvgPoster(title, speaker),
        duration: '',
        created_by: currentAdmin.email,
        created_at: new Date().toISOString()
      };
      state.media.unshift(newItem);
      if (supabaseClient) {
        await supabaseClient.from('media_items').insert(newItem);
      }
      showToast('✅ تم النشر والحفظ الدائم لجميع المستخدمين');
    }

    persistLocal();
    resetMediaForm();
    updateHomeBadges();
    renderMedia();
    renderAdminDashboard();
  }

  function startEditMedia(id) {
    const item = state.media.find((m) => m.id === id);
    if (!item) return;
    document.getElementById('editMediaId').value = item.id;
    document.getElementById('mediaCategory').value = item.category;
    document.getElementById('mediaTitle').value = item.title;
    document.getElementById('mediaSpeaker').value = item.speaker || '';
    document.getElementById('mediaDirectUrl').value = item.file_url.startsWith('http') ? item.file_url : '';
    document.getElementById('mediaFormHeading').textContent = 'تعديل المنشور المحدد';
    document.getElementById('saveMediaBtn').textContent = '💾 حفظ التعديلات';
    document.getElementById('cancelEditMediaBtn').classList.remove('hidden');
    document.getElementById('mediaForm').classList.remove('hidden');
  }

  function resetMediaForm() {
    document.getElementById('mediaForm').reset();
    document.getElementById('editMediaId').value = '';
    document.getElementById('mediaFormHeading').textContent = 'إضافة محتوى جديد (يُحفظ دائماً لجميع المستخدمين)';
    document.getElementById('saveMediaBtn').textContent = '💾 حفظ ونشر للجميع';
    document.getElementById('cancelEditMediaBtn').classList.add('hidden');
    updateFileAcceptHint();
  }

  async function deleteMediaItem(id) {
    if (!(currentAdmin.role === 'super_admin' || currentAdmin.can_delete)) {
      return showToast('لا تملك صلاحية الحذف');
    }
    state.media = state.media.filter((m) => m.id !== id);
    if (supabaseClient) {
      await supabaseClient.from('media_items').delete().eq('id', id);
    }
    persistLocal();
    updateHomeBadges();
    renderMedia();
    renderAdminDashboard();
    showToast('🗑️ تم حذف المنشور نهائياً');
  }

  function renderAdminPrayersForm() {
    const canManage = currentAdmin.role === 'super_admin' || currentAdmin.can_manage_prayers;
    const muezzins = state.staff.filter((s) => s.staff_type === 'muezzin');
    const iqamahs = state.staff.filter((s) => s.staff_type === 'iqamah');

    document.getElementById('adminPrayersFormList').innerHTML = PRAYER_ORDER.map((k) => {
      const cfg = state.prayerSettings[k] || {};
      return `
        <div style="background:var(--surface-alt);border:1px solid var(--border);border-radius:14px;padding:12px;">
          <strong style="color:var(--primary);display:block;margin-bottom:8px;">صلاة ${PRAYER_NAMES[k]}</strong>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;">
            <div class="form-group">
              <label>تعديل الأذان (دقائق +/-)</label>
              <input type="number" class="form-control" id="pr-offset-${k}" value="${cfg.adhan_offset_min || 0}" ${canManage ? '' : 'disabled'} />
            </div>
            <div class="form-group">
              <label>أو وقت أذان ثابت (24س)</label>
              <input type="time" class="form-control" id="pr-fixed-${k}" value="${cfg.adhan_fixed_time || ''}" ${canManage ? '' : 'disabled'} />
            </div>
            <div class="form-group">
              <label>الإقامة بعد الأذان (دقيقة)</label>
              <input type="number" class="form-control" id="iq-delay-${k}" value="${cfg.iqamah_delay_min || 15}" ${canManage ? '' : 'disabled'} />
            </div>
            <div class="form-group">
              <label>أو وقت إقامة ثابت (24س)</label>
              <input type="time" class="form-control" id="iq-fixed-${k}" value="${cfg.iqamah_fixed_time || ''}" ${canManage ? '' : 'disabled'} />
            </div>
            <div class="form-group">
              <label>المؤذن</label>
              <select class="form-control" id="pr-muezzin-${k}" ${canManage ? '' : 'disabled'}>
                <option value="">-- اختر مؤذناً --</option>
                ${muezzins.map((m) => `<option value="${escapeHtml(m.name)}" ${cfg.muezzin_name === m.name ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>المقيم</label>
              <select class="form-control" id="pr-iqamah-${k}" ${canManage ? '' : 'disabled'}>
                <option value="">-- اختر مقيماً --</option>
                ${iqamahs.map((m) => `<option value="${escapeHtml(m.name)}" ${cfg.iqamah_caller_name === m.name ? 'selected' : ''}>${escapeHtml(m.name)}</option>`).join('')}
              </select>
            </div>
          </div>
          ${canManage ? `<button class="btn btn-primary" type="button" onclick="window.App.savePrayerSetting('${k}')">حفظ توقيت ${PRAYER_NAMES[k]}</button>` : '<span class="item-meta">صلاحية عرض فقط</span>'}
        </div>`;
    }).join('');
  }

  async function savePrayerSetting(key) {
    const updated = {
      prayer_key: key,
      adhan_offset_min: Number(document.getElementById(`pr-offset-${key}`).value || 0),
      adhan_fixed_time: document.getElementById(`pr-fixed-${key}`).value || '',
      iqamah_delay_min: Number(document.getElementById(`iq-delay-${key}`).value || 15),
      iqamah_fixed_time: document.getElementById(`iq-fixed-${key}`).value || '',
      muezzin_name: document.getElementById(`pr-muezzin-${key}`).value || '',
      iqamah_caller_name: document.getElementById(`pr-iqamah-${key}`).value || '',
      updated_at: new Date().toISOString()
    };
    state.prayerSettings[key] = updated;
    if (supabaseClient) {
      await supabaseClient.from('prayer_settings').upsert(updated);
    }
    persistLocal();
    renderPrayersPage();
    updateLiveBar();
    showToast(`✅ تم تحديث مواقيت ${PRAYER_NAMES[key]}`);
  }

  function renderAdminStaffLists() {
    const canStaff = currentAdmin.role === 'super_admin' || currentAdmin.can_manage_staff;
    const renderType = (type, elId) => {
      const list = state.staff.filter((s) => s.staff_type === type);
      document.getElementById(elId).innerHTML = list.map((s) => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px dashed var(--border);">
          <span>${escapeHtml(s.name)}</span>
          ${canStaff ? `<button class="btn btn-danger" style="padding:4px 9px;" type="button" onclick="window.App.deleteStaff('${escapeHtml(s.id)}')">حذف</button>` : ''}
        </div>`).join('');
    };
    renderType('muezzin', 'muezzinList');
    renderType('iqamah', 'iqamahList');
  }

  async function addStaff(type) {
    if (!(currentAdmin.role === 'super_admin' || currentAdmin.can_manage_staff)) return showToast('لا تملك صلاحية إدارة المؤذنين والمقيمين');
    const inputId = type === 'muezzin' ? 'newMuezzinName' : 'newIqamahName';
    const name = document.getElementById(inputId).value.trim();
    if (!name) return;
    const row = { id: uuid(), staff_type: type, name };
    state.staff.push(row);
    document.getElementById(inputId).value = '';
    if (supabaseClient) await supabaseClient.from('prayer_staff').insert(row);
    persistLocal();
    renderAdminStaffLists();
    renderAdminPrayersForm();
    showToast('✅ تمت الإضافة');
  }

  async function deleteStaff(id) {
    if (!(currentAdmin.role === 'super_admin' || currentAdmin.can_manage_staff)) return;
    state.staff = state.staff.filter((s) => s.id !== id);
    if (supabaseClient) await supabaseClient.from('prayer_staff').delete().eq('id', id);
    persistLocal();
    renderAdminStaffLists();
    renderAdminPrayersForm();
  }

  function renderAdminsList() {
    document.getElementById('adminsList').innerHTML = state.admins.map((a) => `
      <div class="audio-item" style="padding:10px 12px;">
        <div>
          <div class="item-title" style="font-size:0.92rem;">${escapeHtml(a.name || a.email)} (${escapeHtml(a.email)})</div>
          <div class="item-meta">
            ${a.role === 'super_admin' ? 'المدير الرئيسي (كل الصلاحيات)' :
              `صلاحيات: ${a.can_add ? 'إضافة ' : ''}${a.can_edit ? 'تعديل ' : ''}${a.can_delete ? 'حذف ' : ''}${a.can_manage_prayers ? 'مواقيت ' : ''}${a.can_manage_staff ? 'مؤذنين' : ''}`}
          </div>
        </div>
        ${a.role !== 'super_admin' ? `<button class="btn btn-danger" type="button" onclick="window.App.removeSubAdmin('${escapeHtml(a.email)}')">حذف المشرف</button>` : ''}
      </div>`).join('');
  }

  async function addSubAdmin() {
    if (currentAdmin.role !== 'super_admin') return;
    const email = document.getElementById('newAdminEmail').value.trim().toLowerCase();
    const name = document.getElementById('newAdminName').value.trim() || 'مشرف';
    if (!email) return showToast('أدخل بريد Google للمشرف');

    const newAdmin = {
      email,
      name,
      role: 'admin',
      can_add: document.getElementById('permAdd').checked,
      can_edit: document.getElementById('permEdit').checked,
      can_delete: document.getElementById('permDelete').checked,
      can_manage_prayers: document.getElementById('permPrayers').checked,
      can_manage_staff: document.getElementById('permStaff').checked
    };

    state.admins = state.admins.filter((a) => a.email.toLowerCase() !== email);
    state.admins.push(newAdmin);
    if (supabaseClient) await supabaseClient.from('app_admins').upsert(newAdmin);

    document.getElementById('newAdminEmail').value = '';
    document.getElementById('newAdminName').value = '';
    persistLocal();
    renderAdminDashboard();
    showToast('✅ تم إضافة المشرف وصلاحياته');
  }

  async function removeSubAdmin(email) {
    if (currentAdmin.role !== 'super_admin') return;
    state.admins = state.admins.filter((a) => a.email.toLowerCase() !== email.toLowerCase());
    if (supabaseClient) await supabaseClient.from('app_admins').delete().ilike('email', email);
    persistLocal();
    renderAdminDashboard();
    showToast('تم حذف المشرف');
  }

  /* ======================= واجهة التحكم بالتطبيق ======================= */
  function updateFileAcceptHint() {
    const cat = document.getElementById('mediaCategory').value;
    const input = document.getElementById('mediaFileInput');
    const label = document.getElementById('mediaFileLabel');
    if (cat === 'audio_lectures') {
      input.accept = 'audio/*';
      label.textContent = 'اختر ملفاً صوتياً من الموسيقى / ملفات الصوت (الجوال أو اللابتوب)';
    } else if (cat === 'activity_photos') {
      input.accept = 'image/*';
      label.textContent = 'اختر صورة من المعرض (الجوال أو اللابتوب)';
    } else {
      input.accept = 'video/*';
      label.textContent = 'اختر فيديو من المعرض (الجوال أو اللابتوب)';
    }
  }

  function switchAdminTab(tab) {
    document.querySelectorAll('.admin-tab').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tab));
    ['content', 'prayers', 'staff', 'admins'].forEach((t) => {
      document.getElementById(`admin-tab-${t}`).classList.toggle('hidden', t !== tab);
    });
  }

  function setupPWAAndTheme() {
    if (localStorage.getItem(STORAGE_KEYS.THEME) === 'dark') {
      document.body.classList.add('dark');
    }
    document.getElementById('themeToggleBtn').addEventListener('click', () => {
      document.body.classList.toggle('dark');
      localStorage.setItem(STORAGE_KEYS.THEME, document.body.classList.contains('dark') ? 'dark' : 'light');
    });

    document.getElementById('soundToggleBtn').addEventListener('click', async () => {
      soundAlertsEnabled = !soundAlertsEnabled;
      document.getElementById('soundToggleLabel').textContent = soundAlertsEnabled ? 'التنبيه مفعّل' : 'تفعيل التنبيه';
      if (soundAlertsEnabled && 'Notification' in window && Notification.permission === 'default') {
        await Notification.requestPermission().catch(() => {});
      }
      if (soundAlertsEnabled) {
        playGentleChime('iqamah');
        showToast('🔔 تم تفعيل تنبيه الأذان والإقامة');
      }
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      const btn = document.getElementById('installPwaBtn');
      btn.style.display = 'inline-flex';
      btn.onclick = async () => {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        btn.style.display = 'none';
      };
    });

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  window.App = {
    navigate,
    renderMedia,
    downloadMediaItem,
    playAudio,
    previewVideo,
    previewPhoto,
    setAudioSpeed: (v) => { document.getElementById('mainAudioElement').playbackRate = Number(v || 1); },
    closeAudioPlayer: () => {
      const a = document.getElementById('mainAudioElement');
      a.pause();
      document.getElementById('stickyAudioBar').classList.add('hidden');
    },
    closePreviewModal: () => {
      document.getElementById('previewModalBody').innerHTML = '';
      document.getElementById('mediaPreviewModal').classList.add('hidden');
    },
    shiftCalendarMonth: (delta) => {
      currentCalDate = new Date(currentCalDate.getFullYear(), currentCalDate.getMonth() + delta, 1);
      renderCalendar();
    },
    showDayTimings,
    triggerPrayerAlert,
    openAdminModal,
    closeAdminModal: () => document.getElementById('adminModal').classList.add('hidden'),
    signInWithSupabaseGoogle,
    demoLogin,
    logoutAdmin,
    switchAdminTab,
    updateFileAcceptHint,
    saveMediaItem,
    startEditMedia,
    resetMediaForm,
    deleteMediaItem,
    savePrayerSetting,
    addStaff,
    deleteStaff,
    addSubAdmin,
    removeSubAdmin
  };

  document.addEventListener('DOMContentLoaded', async () => {
    initSupabase();
    setupPWAAndTheme();
    setupSecretAdminTriggers();
    await registerDevice();
    await loadAllData();

    // التحقق من جلسة Supabase OAuth أو الجلسة المحفوظة
    if (supabaseClient) {
      const { data } = await supabaseClient.auth.getSession();
      if (data?.session?.user?.email) {
        await verifyAndSetAdmin(data.session.user.email, data.session.user.user_metadata?.full_name);
      }
    } else {
      const savedSession = JSON.parse(localStorage.getItem(STORAGE_KEYS.CURRENT_ADMIN) || 'null');
      if (savedSession && savedSession.email) {
        currentAdmin = findAdminByEmail(savedSession.email);
      }
    }

    setInterval(updateLiveBar, 1000);
  });
})();
