(function () {
  'use strict';

  const API_URL = '/api/bia-applications';
  function createTimeSlots(startHour, endHour) {
    const slots = [];
    for (let minute = startHour * 60; minute < endHour * 60; minute += 20) {
      const format = (value) => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
      slots.push(`${format(minute)}-${format(minute + 20)}`);
    }
    return slots;
  }
  const fallbackMeta = {
    weekdays: ['pazartesi', 'sali', 'carsamba', 'persembe', 'cuma'],
    timeSlots: ['15:00-15:20', '15:20-15:40', '15:40-16:00', '16:00-16:20', '16:20-16:40', '16:40-17:00', '17:00-17:20', '17:20-17:40', '17:40-18:00'],
    onlineTimeSlots: createTimeSlots(10, 23),
    onlineTimeRanges: ['10:00-13:00', '13:00-15:00', '15:00-17:00', '17:00-19:00', '19:00-21:00', '21:00-23:00']
  };
  const labels = {
    type: { 'yuz-yuze': 'Yüz yüze', online: 'Online' },
    gender: { erkek: 'Erkek', kiz: 'Kız', kadin: 'Kadın' },
    level: { 'hic-bilmiyor': 'Başlangıç', 'elif-ba': 'Elif Ba', okuyabiliyor: 'Okuyabiliyor', 'gelistirmek-istiyor': 'Okuyor, geliştirmek istiyor', tecvid: 'Tecvid' },
    relation: { anne: 'Anne', baba: 'Baba', 'yasal-vasi': 'Yasal vasi', diger: 'Diğer' },
    previous: { evet: 'Evet', hayir: 'Hayır' },
    media: { 'izin-veriyorum': 'İzin veriyor', 'izin-vermiyorum': 'İzin vermiyor', uygulanmiyor: 'Uygulanmıyor' },
    referral: { arkadas: 'Arkadaş', aile: 'Aile', 'bilgilendirme-mesaji': 'Bilgilendirme Mesajı', 'sosyal-medya': 'Sosyal Medya', 'ogrenci-arkadasi': 'Öğrenci arkadaşından', 'arkadas-tavsiyesi': 'Arkadaş tavsiyesi', 'kendi-arastirmam': 'Kendi araştırmam', diger: 'Diğer' },
    days: { pazartesi: 'Pazartesi', sali: 'Salı', carsamba: 'Çarşamba', persembe: 'Perşembe', cuma: 'Cuma' },
    attendance: { katildi: 'Katıldı', gelmedi: 'Gelmedi', mazeretli: 'Mazeretli', eksik: 'Yoklama bekliyor', tatil: 'Tatil' },
    status: {
      yeni: 'Yeni', inceleniyor: 'İnceleniyor', uygun: 'Uygun', yedek: 'Yedek',
      'kayit-tamamlandi': 'Kayıt tamamlandı', 'uygun-degil': 'Uygun değil'
    }
  };

  let applications = [];
  let teachers = [];
  let placements = [];
  let attendanceRecords = [];
  let holidayRecords = [];
  let programEditor = null;
  let programEditorTeacher = '';
  let meta = fallbackMeta;
  let loaded = false;
  let selectedId = '';
  const FLEXIBLE_SLOT = 'Saati serbest';
  let draftSchedule = {};
  let toastTimer = 0;
  let activeApplicationType = '';
  let activeWorkspaceView = 'applications';
  let activeReportView = 'overview';
  let infoRequest = 0;
  let infoStudentId = '';

  function el(id) { return document.getElementById(id); }
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>'"]/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    })[char]);
  }
  function formatDate(value, withTime) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return new Intl.DateTimeFormat('tr-TR', {
      dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {})
    }).format(date);
  }
  function formatPhone(value) {
    const d = String(value || '').replace(/\D/g, '').replace(/^90/, '0');
    if (d.length !== 11) return value || '';
    return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7, 9)} ${d.slice(9)}`;
  }
  function formatNumericDate(value) {
    const parts = String(value || '').split('-');
    if (parts.length !== 3) return value || 'Belirtilmedi';
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  function placementOf(applicationId) {
    return placements.find((item) => item.applicationId === applicationId);
  }
  function teacherOf(teacherId) { return teachers.find((item) => item.id === teacherId); }
  function scopedApplications() {
    return activeApplicationType ? applications.filter((item) => item.applicationType === activeApplicationType) : [];
  }
  function scopedPlacements() {
    return activeApplicationType ? placements.filter((item) => {
      const application = applications.find((record) => record.id === item.applicationId);
      return (item.applicationType || application?.applicationType) === activeApplicationType;
    }) : [];
  }
  function scopedTeachers() {
    return activeApplicationType ? teachers.filter((item) => Array.isArray(item.modes) && item.modes.includes(activeApplicationType)) : [];
  }
  function slotsForType(type) {
    return type === 'online' ? (meta.onlineTimeSlots || fallbackMeta.onlineTimeSlots) : meta.timeSlots;
  }

  function teacherSlots(teacherId) {
    const teacher = teacherOf(teacherId);
    return Array.isArray(teacher?.programSlots) ? teacher.programSlots : meta.timeSlots;
  }

  function programScheduleForDate(placement, date) {
    const version = (placement.programScheduleHistory || []).slice()
      .sort((a, b) => a.beforeDate.localeCompare(b.beforeDate)).find((item) => date < item.beforeDate);
    return (version?.schedule || placement.schedule || []).filter((entry) => !entry.endDate || date <= entry.endDate);
  }

  function programControlIcon() {
    return '<svg class="program-control-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3.75" y="3.75" width="6.5" height="6.5" rx="1.65"/><rect class="program-control-cell program-control-cell-top" x="13.75" y="3.75" width="6.5" height="6.5" rx="1.65"/><rect class="program-control-cell program-control-cell-bottom" x="3.75" y="13.75" width="6.5" height="6.5" rx="1.65"/><rect class="program-control-accent" x="13.75" y="13.75" width="6.5" height="6.5" rx="1.65"/></svg>';
  }

  function editorTeachers() {
    return teachers.filter((teacher) => teacher.modes?.includes('yuz-yuze')).slice().sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }

  function editorScopeIds() {
    return programEditor.scope === 'teachers' ? programEditor.teacherIds : new Set(editorTeachers().filter((teacher) => !Array.isArray(teacher.programSlots)).map((teacher) => teacher.id));
  }

  function programHourUsage(slot) {
    const ids = editorScopeIds();
    return placements.filter((item) => item.applicationType === 'yuz-yuze')
      .flatMap((item) => item.schedule || []).filter((entry) => !entry.extra && ids.has(entry.teacherId) && entry.slot === slot).length;
  }

  function hourRows(slots) {
    return slots.map((slot) => { const [start, end] = slot.split('-'); return { previousSlot: slot, start, end }; });
  }

  function normalizeProgramTime(value) {
    const original = String(value).trim();
    let time = original.replace('.', ':');
    if (/^\d{3,4}$/.test(time)) { time = time.padStart(4, '0'); time = `${time.slice(0, 2)}:${time.slice(2)}`; }
    else if (/^\d{1,2}$/.test(time)) time = `${time.padStart(2, '0')}:00`;
    else if (/^\d{1,2}:\d{2}$/.test(time)) time = time.padStart(5, '0');
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : original;
  }

  function renderProgramHourRows() {
    el('programHoursRows').innerHTML = programEditor.rows.map((row, index) => {
      const usage = row.previousSlot ? programHourUsage(row.previousSlot) : 0;
      return `<div class="program-hour-row" data-hour-row="${index}"><span class="program-hour-number">${index + 1}. saat<small>${usage ? `${usage} ders / hafta` : row.previousSlot ? 'Boş saat' : 'Yeni saat'}</small></span>
        <input type="text" inputmode="numeric" maxlength="5" pattern="([01][0-9]|2[0-3]):[0-5][0-9]" placeholder="09:00" autocomplete="off" spellcheck="false" data-hour-start="${index}" aria-label="${index + 1}. ders başlangıcı, 24 saat" aria-describedby="programHoursTimeHint" value="${escapeHtml(row.start)}" required>
        <input type="text" inputmode="numeric" maxlength="5" pattern="([01][0-9]|2[0-3]):[0-5][0-9]" placeholder="09:20" autocomplete="off" spellcheck="false" data-hour-end="${index}" aria-label="${index + 1}. ders bitişi, 24 saat" aria-describedby="programHoursTimeHint" value="${escapeHtml(row.end)}" required>
        <button type="button" class="program-hour-remove" data-hour-remove="${index}" aria-label="${index + 1}. ders saatini kaldır" title="${usage ? 'Önce bu saatteki dersleri başka bir saate taşıyın' : 'Ders saatini kaldır'}" ${usage ? 'disabled' : ''}>×</button></div>`;
    }).join('');
    updateProgramHoursFeedback();
  }

  function renderProgramTeacherChoices() {
    const query = el('programHoursTeacherSearch').value.trim().toLocaleLowerCase('tr-TR');
    const choices = editorTeachers().filter((teacher) => !query || teacher.name.toLocaleLowerCase('tr-TR').includes(query));
    el('programHoursTeacherList').innerHTML = choices.map((teacher) => `<label><input type="checkbox" data-program-hour-teacher="${escapeHtml(teacher.id)}" ${programEditor.teacherIds.has(teacher.id) ? 'checked' : ''}><span>${escapeHtml(teacher.name)}</span><small>${Array.isArray(teacher.programSlots) ? 'Özel program' : 'Ortak program'}</small></label>`).join('') || '<p>Hoca bulunamadı.</p>';
    const ids = [...programEditor.teacherIds];
    const different = ids.length > 1 && ids.some((id) => JSON.stringify(teacherSlots(id)) !== JSON.stringify(teacherSlots(ids[0])));
    el('programHoursSelection').textContent = ids.length ? `${ids.length} hoca seçildi.${different ? ' Programları farklı; kaydedince aşağıdaki saatler tüm seçili hocalara uygulanır.' : ''}` : 'Düzenlemek istediğiniz hoca veya hocaları seçin.';
    el('programHoursReset').hidden = programEditor.scope !== 'teachers' || !ids.some((id) => Array.isArray(teacherOf(id)?.programSlots));
    el('programHoursReset').textContent = ids.length === 1 ? 'Ortak programa döndür' : 'Seçili hocaları ortak programa döndür';
    if (programEditor.scope === 'teachers') {
      el('programHoursTitle').textContent = ids.length === 1 ? teacherOf(ids[0]).name : ids.length ? `${ids.length} hocanın programı` : 'Hoca seçin';
      el('programHoursDescription').textContent = ids.length === 1
        ? `Ders saati ekleyin, değiştirin veya kaldırın. Değişiklikler yalnızca ${teacherOf(ids[0]).name} için geçerlidir.`
        : 'Düzenlenen ders saatleri yalnızca aşağıda seçtiğiniz hocalara uygulanır.';
    }
  }

  function updateProgramHoursFeedback() {
    if (!programEditor) return;
    const rows = programEditor.rows;
    const sorted = rows.filter((row) => row.start && row.end).slice().sort((a, b) => a.start.localeCompare(b.start));
    const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
    const invalidFormat = rows.some((row) => !timePattern.test(row.start) || !timePattern.test(row.end));
    const invalid = rows.some((row) => row.start >= row.end);
    const overlap = sorted.some((row, index) => index > 0 && row.start < sorted[index - 1].end);
    const noTeachers = programEditor.scope === 'teachers' && !programEditor.teacherIds.size;
    const error = invalidFormat ? 'Saatleri 24 saat biçiminde yazın (ör. 09:00 veya 15:30).' : invalid ? 'Her satırda başlangıç ve bitiş saatini kontrol edin.' : overlap ? 'Ders saatleri birbiriyle çakışıyor.' :
      programEditor.scope === 'general' && !rows.length ? 'Ortak programda en az bir ders saati olmalı.' : '';
    el('programHoursFeedback').textContent = error;
    el('programHoursSave').disabled = Boolean(error || noTeachers || programEditor.saving);
    el('programHoursAdd').disabled = rows.length >= 72 || programEditor.saving;
    let moved = 0;
    rows.forEach((row) => { if (row.previousSlot && `${row.start}-${row.end}` !== row.previousSlot) moved += programHourUsage(row.previousSlot); });
    el('programHoursImpact').textContent = `${editorScopeIds().size} hoca · ${rows.length} ders saati.${moved ? ` ${moved} haftalık ders yeni saate taşınacak.` : ''} Geçmiş günlerin yoklamaları korunur. Atanmış ders bulunan saatler taşınmadan kaldırılamaz.`;
    rows.forEach((row, index) => el('programHoursRows').querySelectorAll(`[data-hour-row="${index}"] input`).forEach((input) => input.setAttribute('aria-invalid', String(Boolean(input.value && (!timePattern.test(input.value) || (timePattern.test(row.start) && timePattern.test(row.end) && row.start >= row.end)))))));
  }

  function openProgramHours(scope, teacherId) {
    if (activeApplicationType !== 'yuz-yuze') return;
    if (scope === 'teachers' && !teacherOf(teacherId)) return;
    programEditorTeacher = teacherId || '';
    const ids = new Set(teacherId ? [teacherId] : []);
    const slots = teacherId ? teacherSlots(teacherId) : meta.timeSlots;
    programEditor = { scope, teacherIds: ids, revision: meta.programRevision || 0, rows: hourRows(slots), dirty: false, saving: false };
    el('programHoursTitle').textContent = 'Genel programı düzenle';
    el('programHoursDescription').textContent = 'Ortak programı kullanan hocaların ders saatlerini ekleyin, değiştirin veya kaldırın. Özel programı olan hocalar kendi saatlerini korur.';
    el('programHoursTeachers').hidden = scope !== 'teachers';
    el('programHoursTeachers').open = false;
    el('programHoursTeacherSearch').value = '';
    el('programHoursSave').textContent = 'Değişiklikleri kaydet';
    renderProgramTeacherChoices(); renderProgramHourRows();
    el('programHoursDialog').showModal();
  }

  function closeProgramHours() {
    if (programEditor?.saving) return;
    el('programHoursDialog').close(); programEditor = null;
  }

  async function saveProgramHours(reset = false) {
    if (!programEditor || programEditor.saving) return;
    if (!reset && el('programHoursSave').disabled) return;
    if (programEditor.scope === 'teachers' && !programEditor.teacherIds.size) return;
    programEditor.saving = true;
    el('programHoursSave').textContent = 'Kaydediliyor…';
    updateProgramHoursFeedback();
    el('programHoursDialog').querySelectorAll('input, button').forEach((control) => { control.disabled = true; });
    try {
      const result = await api('POST', { action: 'program-hours-save', scope: programEditor.scope,
        teacherIds: [...programEditor.teacherIds], revision: programEditor.revision, reset,
        changes: programEditor.rows.map((row) => ({ previousSlot: row.previousSlot, slot: `${row.start}-${row.end}` })) });
      const refreshed = await load(true);
      programEditor.saving = false; closeProgramHours();
      toast(refreshed ? `Program kaydedildi. ${result.data.affectedTeachers} hocaya uygulandı.` : 'Program kaydedildi; güncel görünüm için sayfayı yenileyin.', refreshed ? undefined : 'error');
    } catch (error) {
      programEditor.saving = false;
      programEditor.error = error.message;
    } finally {
      el('programHoursSave').textContent = 'Değişiklikleri kaydet';
      el('programHoursDialog').querySelectorAll('input, button').forEach((control) => { control.disabled = false; });
      if (programEditor) { renderProgramHourRows(); if (programEditor.error) el('programHoursFeedback').textContent = programEditor.error; }
    }
  }
  function rangeMinutes(value) {
    const [start, end] = String(value || '').split('-').map((part) => {
      const [hours, minutes] = part.split(':').map(Number);
      return hours * 60 + minutes;
    });
    return { start: Number.isFinite(start) ? start : Infinity, end };
  }
  function toast(message, tone) {
    const node = el('appsToast');
    node.textContent = message;
    node.className = `apps-toast is-visible ${tone === 'error' ? 'is-error' : 'is-success'}`;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { node.className = 'apps-toast'; }, 3200);
  }

  async function api(method, body) {
    const response = await fetch(API_URL, {
      method,
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401) {
      logout();
      throw new Error('Oturum süresi doldu.');
    }
    if (!response.ok) throw new Error(result.error || 'İşlem tamamlanamadı.');
    return result;
  }

  function filterData() {
    const query = el('appsSearch').value.trim().toLocaleLowerCase('tr-TR');
    const gender = el('appsGender').value;
    const grade = el('appsGrade').value;
    const level = el('appsLevel').value;
    const previousTraining = el('appsPreviousTraining').value;
    const status = el('appsStatus').value;
    const planState = el('appsPlanState').value;
    const teacherId = el('appsTeacher').value;
    const from = el('appsFrom').value;
    const to = el('appsTo').value;

    return scopedApplications().filter((item) => {
      const placement = placementOf(item.id);
      const haystack = [item.studentName, item.guardianName, item.guardianPhone, item.reference, item.school,
        item.secondGuardianName, item.secondGuardianPhone, item.motherName, item.motherPhone, item.fatherName, item.fatherPhone, item.location, item.province, item.district]
        .join(' ').toLocaleLowerCase('tr-TR');
      const date = String(item.createdAt || '').slice(0, 10);
      return (!query || haystack.includes(query)) &&
        (!gender || item.gender === gender) && (!grade || item.grade === grade) &&
        (!level || item.quranLevel === level) &&
        (!previousTraining || item.previousTraining === previousTraining) &&
        (!status || item.status === status) &&
        (!planState || (planState === 'planned' ? hasCurrentPlan(placement) : !hasCurrentPlan(placement))) &&
        (!teacherId || placement?.teacherId === teacherId || placement?.schedule?.some((entry) => entry.teacherId === teacherId)) &&
        (!from || date >= from) && (!to || date <= to);
    });
  }

  function renderStats() {
    const modeApplications = scopedApplications();
    const modePlacements = scopedPlacements().filter(hasCurrentPlan);
    const modeTeachers = scopedTeachers();
    const modeAttendance = attendanceRecords.filter((item) =>
      (item.applicationType || placementOf(item.applicationId)?.applicationType) === activeApplicationType);
    el('appsTotal').textContent = modeApplications.length;
    el('appsNew').textContent = modeApplications.filter((item) => item.status === 'yeni').length;
    el('appsPlanned').textContent = modePlacements.length;
    el('appsPlanned').previousElementSibling.textContent = activeApplicationType === 'online' ? 'Öğretmen atandı' : 'Programı hazır';
    el('appsRegistered').textContent = modeApplications.filter((item) => item.status === 'kayit-tamamlandi').length;
    el('appsTabApplicationCount').textContent = modeApplications.length;
    el('appsTabTeacherCount').textContent = modeTeachers.length;
    el('appsTabScheduleCount').textContent = modePlacements.length;
    el('appsTabReportCount').textContent = modeAttendance.length;
    el('appsTabSchedule').hidden = activeApplicationType === 'online';
    ['yuz-yuze', 'online'].forEach((type) => {
      const rows = applications.filter((item) => item.applicationType === type);
      const waiting = rows.filter((item) => !hasCurrentPlan(placementOf(item.id)) && ['yeni', 'inceleniyor', 'uygun'].includes(item.status)).length;
      const prefix = type === 'online' ? 'appsOnline' : 'appsFace';
      el(`${prefix}Total`).textContent = rows.length;
      el(`${prefix}Waiting`).textContent = waiting;
    });
    const demoApplications = applications.filter((item) => item.isDemo).length;
    const demoTeachers = teachers.filter((item) => item.isDemo).length;
    const demoPlacements = placements.filter((item) => item.isDemo).length;
    const demoButton = el('programDemoSeed');
    const hasDemoData = demoApplications + demoTeachers + demoPlacements > 0;
    demoButton.dataset.mode = hasDemoData ? 'refresh' : 'seed';
    demoButton.textContent = hasDemoData ? 'Test verisini güncelle' : 'Test verisini kur';
    el('dataCountApplications').textContent = applications.length;
    el('dataCountTeachers').textContent = teachers.length;
    el('dataCountAssignments').textContent = placements.length;
    el('dataCountDemo').textContent = demoApplications + demoTeachers + demoPlacements;
  }

  function renderTeacherFilter() {
    const value = el('appsTeacher').value;
    el('appsTeacher').innerHTML = '<option value="">Tümü</option>' + scopedTeachers()
      .slice().sort((a, b) => a.name.localeCompare(b.name, 'tr'))
      .map((teacher) => `<option value="${escapeHtml(teacher.id)}">${escapeHtml(teacher.name)}${teacher.active ? '' : ' · Pasif'}</option>`).join('');
    el('appsTeacher').value = value;
  }

  function compactProgram(item, placement) {
    if (!placement) return '<span class="program-state is-empty">Atama bekliyor</span>';
    if (item.applicationType === 'online') {
      const teacherName = placement.teacherName || teacherOf(placement.teacherId)?.name || 'Öğretmen bilgisi eksik';
      return `<span class="program-state is-ready">Öğretmen atandı</span><span class="program-names">${escapeHtml(teacherName)}</span>`;
    }
    const schedule = activeSchedule(placement);
    if (!schedule.length) return '<span class="program-state is-empty">Plan sona erdi</span>';
    const names = [...new Set(schedule.map((entry) => entry.teacherName || teacherOf(entry.teacherId)?.name).filter(Boolean))];
    const modes = [...new Set(schedule.map((entry) => labels.type[entry.lessonMode || item.applicationType]))];
    const detail = schedule.some((entry) => entry.extra) ? ` · ${modes.join(' / ')}` : '';
    return `<span class="program-state is-ready">${schedule.length} gün planlandı${detail}</span><span class="program-names">${escapeHtml(names.join(', '))}</span>`;
  }

  function renderTable() {
    const filtered = filterData();
    el('appsResultCount').textContent = `${filtered.length} başvuru gösteriliyor`;
    const body = el('appsTableBody');
    if (!filtered.length) {
      body.innerHTML = '<tr><td colspan="9" class="apps-empty">Filtrelerle eşleşen başvuru bulunamadı.</td></tr>';
      return;
    }
    body.innerHTML = filtered.map((item, index) => {
      const placement = placementOf(item.id);
      const messageButton = item.status === 'uygun-degil'
        ? `<button type="button" class="btn app-copy" data-copy-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.studentName)} için WhatsApp'ta uygun değil mesajını aç">Uygun Değil Mesajı</button>`
        : item.status === 'kayit-tamamlandi' && hasCurrentPlan(placement)
          ? `<button type="button" class="btn app-copy" data-copy-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.studentName)} için WhatsApp'ta kayıt tamamlandı mesajını aç">${item.applicationType === 'online' ? 'Online Kayıt Tamamlandı Mesajı' : 'Kayıt Tamamlandı Mesajı'}</button>` : '';
      const teacherMessageButton = item.applicationType === 'online'
        ? `<button type="button" class="btn app-copy-teacher" data-teacher-copy-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.studentName)} için hocaya gönderilecek mesajı kopyala">Hocaya mesaj</button>` : '';
      const guardianActions = `<label class="guardian-sent-toggle"><input type="checkbox" data-guardian-sent-id="${escapeHtml(item.id)}" ${item.guardianMessageSent ? 'checked' : ''} aria-label="${escapeHtml(item.studentName)} velisine mesaj gönderildi"><span>Mesaj gönderildi</span></label>`;
      return `<tr data-id="${escapeHtml(item.id)}" tabindex="0" style="--row-index:${index}" aria-label="${escapeHtml(item.studentName)} başvurusunu aç">
        <td>${escapeHtml(formatDate(item.createdAt, false))}</td>
        <td><span class="student-name-with-info"><span class="app-student">${escapeHtml(item.studentName)}</span>${studentInfoButton(item.id, item.studentName)}</span><span class="app-ref">${escapeHtml(item.reference)}</span></td>
        <td>${escapeHtml(labels.type[item.applicationType] || item.applicationType)}</td>
        <td>${escapeHtml(labels.gender[item.gender] || item.gender)}</td>
        <td>${escapeHtml(item.grade)}. sınıf</td>
        <td>${escapeHtml(labels.level[item.quranLevel] || item.quranLevel)}</td>
        <td>${compactProgram(item, placement)}</td>
        <td><span class="app-status app-status-${escapeHtml(item.status)}">${escapeHtml(labels.status[item.status] || item.status)}</span></td>
        <td><div class="app-row-actions"><button type="button" class="btn btn-gray app-open" data-open-id="${escapeHtml(item.id)}">İncele</button>${teacherMessageButton}${messageButton}${guardianActions}</div></td>
      </tr>`;
    }).join('');
  }

  function renderTeacherGrid() {
    const query = el('appsTeacherSearch').value.trim().toLocaleLowerCase('tr-TR');
    const state = el('appsTeacherState').value;
    const filtered = scopedTeachers().filter((teacher) => {
      const haystack = `${teacher.name} ${teacher.phone} ${teacher.username || ''}`.toLocaleLowerCase('tr-TR');
      return (!query || haystack.includes(query)) && (!state || (state === 'active' ? teacher.active : !teacher.active));
    });
    el('appsTeacherResult').textContent = `${filtered.length} öğretmen`;
    if (!filtered.length) {
      el('appsTeacherGrid').innerHTML = '<div class="teacher-empty"><strong>Henüz eşleşen öğretmen yok.</strong><span>Yeni bir öğretmen ekleyerek ders planlamaya başlayabilirsiniz.</span></div>';
      return;
    }
    el('appsTeacherGrid').innerHTML = filtered
      .slice().sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'tr'))
      .map((teacher, index) => {
        const assigned = scopedPlacements().filter((placement) => placement.teacherId === teacher.id || activeSchedule(placement).some((entry) => entry.teacherId === teacher.id)).length;
        return `<article class="teacher-card ${teacher.active ? '' : 'is-passive'}" style="--card-index:${index}">
          <div class="teacher-card-top"><span class="teacher-avatar">${escapeHtml(teacher.name.charAt(0).toLocaleUpperCase('tr-TR'))}</span><span class="teacher-status">${teacher.active ? 'Aktif' : 'Pasif'}</span></div>
          <h3>${escapeHtml(teacher.name)}</h3><a href="tel:${escapeHtml(teacher.phone)}">${escapeHtml(formatPhone(teacher.phone))}</a>
          <div class="teacher-tags">${teacher.modes.map((mode) => `<span>${escapeHtml(labels.type[mode])}</span>`).join('')}<span>${teacher.hasLogin ? `Giriş: ${escapeHtml(teacher.username)}` : 'Giriş eksik'}</span></div>
          <div class="teacher-days-strip">${meta.weekdays.map((day) => `<span class="${teacher.days.includes(day) ? 'is-on' : ''}" title="${labels.days[day]}">${labels.days[day].slice(0, 2)}</span>`).join('')}</div>
          <div class="teacher-card-foot"><span>${escapeHtml(labels.gender[teacher.gender])} · ${assigned} öğrenci</span><button type="button" class="teacher-edit" data-teacher-id="${escapeHtml(teacher.id)}">Düzenle</button></div>
        </article>`;
      }).join('');
  }

  function filteredTeacherRows() {
    const query = el('appsTeacherSearch').value.trim().toLocaleLowerCase('tr-TR');
    const state = el('appsTeacherState').value;
    return scopedTeachers().filter((teacher) => {
      const haystack = `${teacher.name} ${teacher.phone} ${teacher.username || ''}`.toLocaleLowerCase('tr-TR');
      return (!query || haystack.includes(query)) && (!state || (state === 'active' ? teacher.active : !teacher.active));
    }).map((teacher) => {
      const assigned = scopedPlacements().filter((placement) => placement.teacherId === teacher.id || activeSchedule(placement).some((entry) => entry.teacherId === teacher.id)).length;
      return {
        'Öğretmen': teacher.name,
        'Telefon': formatPhone(teacher.phone),
        'Cinsiyet': labels.gender[teacher.gender] || teacher.gender || '',
        'Eğitim Türü': (teacher.modes || []).map((mode) => labels.type[mode] || mode).join(', '),
        'Uygun Günler': (teacher.days || []).map((day) => labels.days[day] || day).join(', '),
        'Durum': teacher.active ? 'Aktif' : 'Pasif',
        'Kullanıcı Adı': teacher.username || '',
        'Atanmış Öğrenci Sayısı': assigned
      };
    });
  }

  function hasCurrentPlan(placement) {
    return Boolean(placement && (placement.teacherId || activeSchedule(placement).length));
  }

  function activeSchedule(placement) {
    const today = dateValue(new Date());
    return (placement.schedule || []).filter((entry) => !entry.endDate || entry.endDate >= today);
  }

  function programEntries() {
    return scopedPlacements().flatMap((placement) => {
      const application = applications.find((item) => item.id === placement.applicationId);
      return activeSchedule(placement).map((entry) => ({
        ...entry,
        applicationId: placement.applicationId,
        applicationReference: placement.applicationReference || application?.reference || '',
        studentName: placement.studentName || application?.studentName || 'Öğrenci',
        applicationType: placement.applicationType || application?.applicationType || '',
        startDate: placement.startDate || '',
        teacherName: entry.teacherName || teacherOf(entry.teacherId)?.name || 'Arşiv öğretmen',
        isDemo: placement.isDemo === true || application?.isDemo === true
      }));
    });
  }

  function filteredProgramEntries() {
    return programViewData().entries.map((entry) => ({
      'Gün': labels.days[entry.day] || entry.day,
      'Saat': entry.slot,
      'Öğretmen': entry.teacherName,
      'Öğrenci': entry.studentName,
      'Başvuru No': entry.applicationReference,
      'Eğitim Türü': labels.type[entry.lessonMode || entry.applicationType] || entry.applicationType,
      'Başlangıç Tarihi': entry.startDate || ''
    }));
  }

  function programViewData() {
    const entries = programEntries();
    return window.BIAProgramExcel.selectProgram({
      entries, teachers: programTeachers(entries), days: meta.weekdays,
      slots: slotsForType(activeApplicationType),
      filters: {
        query: el('programSearch').value, day: el('programDay').value,
        teacher: el('programTeacher').value, slot: el('programSlot').value,
        gender: el('programGender').value
      }
    });
  }

  function programTeachers(entries) {
    const result = scopedTeachers().slice();
    const known = new Set(result.map((teacher) => teacher.id));
    entries.forEach((entry) => {
      if (known.has(entry.teacherId)) return;
      known.add(entry.teacherId);
      const teacherEntries = entries.filter((item) => item.teacherId === entry.teacherId);
      result.push({
        id: entry.teacherId, name: entry.teacherName, phone: '', active: false, gender: '',
        modes: [...new Set(teacherEntries.map((item) => item.applicationType).filter(Boolean))],
        days: [...new Set(teacherEntries.map((item) => item.day))], archived: true
      });
    });
    return result;
  }

  function renderProgramFilters() {
    const entries = programEntries();
    const slots = [...new Set([...slotsForType(activeApplicationType), ...scopedTeachers().flatMap((teacher) => teacher.programSlots || []), ...entries.map((entry) => entry.slot)])].sort();
    const teacherValue = el('programTeacher').value;
    const slotValue = el('programSlot').value;
    el('programTeacher').innerHTML = '<option value="">Tüm öğretmenler</option>' + programTeachers(entries)
      .filter((teacher) => !el('programGender').value || teacher.gender === el('programGender').value)
      .slice().sort((a, b) => a.name.localeCompare(b.name, 'tr'))
      .map((teacher) => `<option value="${escapeHtml(teacher.id)}">${escapeHtml(teacher.name)}${teacher.active ? '' : ' · Pasif'}</option>`).join('');
    el('programTeacher').value = [...el('programTeacher').options].some((option) => option.value === teacherValue) ? teacherValue : '';
    el('programSlot').innerHTML = '<option value="">Tüm saatler</option>' + slots
      .map((slot) => `<option value="${escapeHtml(slot)}">${escapeHtml(slot)}</option>`).join('');
    el('programSlot').value = slots.includes(slotValue) ? slotValue : '';
  }

  function renderProgramSummary(entries) {
    const slots = slotsForType(activeApplicationType);
    el('programActiveTeachers').textContent = scopedTeachers().filter((teacher) => teacher.active).length;
    el('programAssignedStudents').textContent = new Set(entries.map((entry) => entry.applicationId)).size;
    el('programWeeklyLessons').textContent = entries.length;
    const slotCounts = new Map();
    entries.filter((entry) => entry.slot !== FLEXIBLE_SLOT).forEach((entry) => slotCounts.set(entry.slot, (slotCounts.get(entry.slot) || 0) + 1));
    const busiest = [...slotCounts.entries()].sort((a, b) => b[1] - a[1] || slots.indexOf(a[0]) - slots.indexOf(b[0]))[0];
    el('programBusiestSlot').textContent = busiest ? busiest[0].replace(/:/g, '.') : '—';
  }

  function renderProgram() {
    const entries = programEntries();
    const view = programViewData();
    const slots = view.slots;
    renderProgramSummary(view.entries);
    el('programActiveTeachers').textContent = view.teachers.filter((teacher) => teacher.active).length;
    const cards = [];

    view.teachers.forEach((teacher) => {
        const allTeacherEntries = entries.filter((entry) => entry.teacherId === teacher.id);
        const totalStudents = new Set(allTeacherEntries.map((entry) => entry.applicationId)).size;
        const totalLessons = allTeacherEntries.length;
        const capacity = Math.max(1, (teacher.days || []).length * teacherSlots(teacher.id).length);
        const occupancy = Math.min(100, Math.round(allTeacherEntries.filter((entry) => !entry.extra).length / capacity * 100));
        const displayDays = view.days;
        const dayColumns = displayDays.map((day, dayIndex) => {
          const allDayEntries = allTeacherEntries.filter((entry) => entry.day === day);
          const slotBlocks = [];
          slots.filter((slot) => teacherSlots(teacher.id).includes(slot) || allDayEntries.some((entry) => entry.slot === slot)).forEach((slot) => {
            const cell = view.cell(teacher, day, slot);
            if (cell.state === 'off') {
              slotBlocks.push(`<li class="program-off-slot"><span class="program-slot-state">${escapeHtml(cell.text)}</span><time>${escapeHtml(slot.replace(/:/g, '.').replace('-', ' – '))}</time></li>`);
              return;
            }
            if (cell.state === 'open') {
              slotBlocks.push(`<li class="program-open-slot"><span class="program-slot-state">Müsait</span><time>${escapeHtml(slot.replace(/:/g, '.').replace('-', ' – '))}</time></li>`);
              return;
            }
            const buttons = cell.assigned.map((assigned) => `<button type="button" data-program-open="${escapeHtml(assigned.applicationId)}" aria-label="${escapeHtml(assigned.studentName)} başvurusunu incele">İncele</button>`).join('');
            slotBlocks.push(`<li class="program-busy-slot"><span class="program-slot-state">Dolu · ${cell.assigned.map((assigned) => `${escapeHtml(assigned.studentName)}${assigned.extra ? ` · Ek ders · ${labels.type[assigned.lessonMode]}` : ''}${studentInfoButton(assigned.applicationId, assigned.studentName)}`).join(', ')}</span><time>${escapeHtml(slot.replace(/:/g, '.').replace('-', ' – '))}</time>${buttons}</li>`);
          });
          const workingDay = (teacher.days || []).includes(day) || allDayEntries.length > 0;
          return `<section class="program-day-column" style="--day-index:${dayIndex}">
            <header><div><span>${escapeHtml(labels.days[day].slice(0, 2).toLocaleUpperCase('tr-TR'))}</span><h4>${escapeHtml(labels.days[day])}</h4></div><em>${allDayEntries.length} ders</em></header>
            ${workingDay ? `<ol class="program-day-slots">${slotBlocks.join('')}</ol>` : '<div class="program-day-empty">Bu gün çalışma günü değil</div>'}
          </section>`;
        }).join('');
        const testTag = (teacher.isDemo ? '<span class="program-demo-tag">Test</span>' : '') + (Array.isArray(teacher.programSlots) ? '<span class="program-custom-label">Özel program</span>' : '');
        const editButton = teacher.archived ? '' : `<button type="button" class="program-icon-button" data-program-teacher-edit="${escapeHtml(teacher.id)}" aria-label="${escapeHtml(teacher.name)} programını düzenle" title="${escapeHtml(teacher.name)} programını düzenle" aria-haspopup="dialog" aria-controls="programHoursDialog">${programControlIcon()}</button>`;
        const printButton = totalLessons ? `<button type="button" class="btn program-print-button" data-program-print="${escapeHtml(teacher.id)}">Not kağıdı yazdır</button>` : '';
        cards.push(`<article class="program-teacher-card ${teacher.active ? '' : 'is-passive'}" style="--program-index:${cards.length}">
          <header class="program-teacher-head">
            <div class="program-teacher-identity"><span class="teacher-avatar">${escapeHtml(teacher.name.charAt(0).toLocaleUpperCase('tr-TR'))}</span><div><div class="program-teacher-name"><h3>${escapeHtml(teacher.name)}</h3>${testTag}<span class="teacher-status">${teacher.active ? 'Aktif' : teacher.archived ? 'Arşiv' : 'Pasif'}</span>${editButton}</div><small>${escapeHtml((teacher.days || []).map((day) => labels.days[day]).join(', ') || 'Çalışma günü yok')}</small></div>${printButton}</div>
            <div class="program-load-summary"><div><span><strong>${totalStudents}</strong> öğrenci</span><span><strong>${totalLessons}</strong> ders / hafta</span></div><div class="program-load-meter" aria-label="Yüzde ${occupancy} doluluk"><i style="--load:${occupancy}%"></i></div><small>${occupancy}% haftalık doluluk</small></div>
          </header>
          <div class="program-slot-legend"><span><i class="is-open"></i>Müsait saat</span><span><i class="is-busy"></i>Dolu ders saati</span><span><i class="is-off"></i>Çalışmıyor / Pasif</span></div>
          <div class="program-week" style="--day-count:${Math.max(1, displayDays.length)}">${dayColumns || '<div class="program-card-empty">Bu öğretmene henüz ders atanmamış.</div>'}</div>
        </article>`);
      });

    el('programFilterResult').textContent = `${cards.length} öğretmen gösteriliyor`;
    if (!cards.length) {
      const hasTeachers = scopedTeachers().length > 0;
      el('programBoard').innerHTML = `<div class="program-empty-state"><span aria-hidden="true">${hasTeachers ? '⌕' : '+'}</span><strong>${hasTeachers ? 'Filtrelerle eşleşen ders bulunamadı.' : 'Henüz öğretmen kaydı yok.'}</strong><p>${hasTeachers ? 'Filtreleri temizleyin veya Başvurular bölümünden bir öğrenciye program atayın.' : 'Önce Öğretmenler bölümünden çalışma günleriyle birlikte öğretmen ekleyin.'}</p></div>`;
      return;
    }
    el('programBoard').innerHTML = cards.join('');
  }

  function dateValue(date) {
    const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return shifted.toISOString().slice(0, 10);
  }

  function addDays(value, amount) {
    const date = new Date(`${value}T12:00:00`);
    date.setDate(date.getDate() + amount);
    return dateValue(date);
  }

  function thisWeekRange() {
    const today = new Date();
    const day = today.getDay() || 7;
    const monday = new Date(today);
    monday.setDate(today.getDate() - day + 1);
    return { from: dateValue(monday), to: dateValue(today) };
  }

  function dayForDate(value) {
    return meta.weekdays[(new Date(`${value}T12:00:00`).getDay() || 7) - 1] || '';
  }

  function holidayForDate(date, type = activeApplicationType) {
    return holidayRecords.find((item) => item.lessonDate === date && item.applicationType === type);
  }

  function renderHolidayControls() {
    const input = el('reportsHolidayDate');
    const today = dateValue(new Date());
    input.min = addDays(today, -120);
    input.max = addDays(today, 365);
    if (!input.value) input.value = today;
    const holiday = holidayForDate(input.value);
    el('reportsHolidaySave').textContent = holiday ? 'Tatili kaldır' : 'Tatil olarak işaretle';
    el('reportsHolidayHelp').textContent = `${labels.type[activeApplicationType] || 'Seçili eğitim türü'} için seçilen günün tüm dersleri tatil olur; yoklama ve katılım oranlarına dahil edilmez.`;
    el('reportsHolidayState').textContent = holiday ? 'Seçilen gün tatil.' : 'Seçilen gün tatil olarak işaretli değil.';
    el('reportsHolidayList').innerHTML = holidayRecords.filter((item) => item.applicationType === activeApplicationType)
      .sort((a, b) => a.lessonDate.localeCompare(b.lessonDate))
      .map((item) => `<button type="button" data-holiday-date="${escapeHtml(item.lessonDate)}" aria-label="${escapeHtml(formatDate(`${item.lessonDate}T12:00:00`))} tatilini seç">${escapeHtml(formatDate(`${item.lessonDate}T12:00:00`))} · Tatil</button>`).join('');
  }

  async function saveHoliday() {
    const date = el('reportsHolidayDate').value;
    const type = activeApplicationType;
    if (!date || !dayForDate(date)) return toast('Tatil için hafta içinden bir gün seçin.', 'error');
    const holiday = !holidayForDate(date, type);
    const button = el('reportsHolidaySave');
    button.disabled = true;
    try {
      await api('POST', { action: 'attendance-holiday-save', date, applicationType: type, holiday });
      await load(true);
      toast(holiday ? 'Günün tüm dersleri tatil olarak işaretlendi.' : 'Tatil kaldırıldı. Önceki yoklama kayıtları korundu.');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
      renderHolidayControls();
    }
  }

  function consecutiveAbsenceCounts() {
    const today = dateValue(new Date());
    const lowerBound = addDays(today, -365);
    const saved = new Map(attendanceRecords.map((item) => [
      `${item.teacherId}|${item.applicationId}|${item.lessonDate}|${item.slot}`, item
    ]));
    const timelines = new Map();
    scopedPlacements().forEach((placement) => {
      if (!placement.schedule?.length && !placement.programScheduleHistory?.length) return;
      const earliestSaved = attendanceRecords.filter((item) => item.applicationId === placement.applicationId)
        .map((item) => item.lessonDate).filter(Boolean).sort()[0];
      const start = [placement.startDate || earliestSaved || lowerBound, lowerBound].sort().at(-1);
      let date = start;
      let guard = 0;
      while (date <= today && guard < 370) {
        const day = dayForDate(date);
        programScheduleForDate(placement, date).filter((entry) => entry.day === day).forEach((entry) => {
          if (holidayForDate(date, placement.applicationType || activeApplicationType)) return;
          const key = `${placement.applicationId}|${placement.studentName || ''}`;
          if (!timelines.has(key)) timelines.set(key, []);
          const record = saved.get(`${entry.teacherId}|${placement.applicationId}|${date}|${entry.slot}`);
          timelines.get(key).push({ date, slot: entry.slot, status: record?.status || 'eksik' });
        });
        date = addDays(date, 1);
        guard += 1;
      }
    });
    const result = new Map();
    timelines.forEach((lessons, key) => {
      lessons.sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot));
      let count = 0;
      for (let index = lessons.length - 1; index >= 0 && lessons[index].status === 'gelmedi'; index -= 1) count += 1;
      result.set(key, count);
    });
    return result;
  }

  function guardianPhoneFor(application) {
    return application.guardianPhone || application.secondGuardianPhone || application.motherPhone || application.fatherPhone || '';
  }

  function whatsappPhone(value) {
    let digits = String(value || '').replace(/\D/g, '');
    if (digits.startsWith('0090')) digits = digits.slice(2);
    if (digits.startsWith('0')) digits = `90${digits.slice(1)}`;
    else if (digits.length === 10) digits = `90${digits}`;
    return /^90\d{10}$/.test(digits) ? digits : '';
  }

  function openAttendanceMessage(studentName, type, phone) {
    const name = `*${studentName}*`;
    const warning = `🌿 *Kıymetli Velimiz,*\n\nÖğrencimiz ${name} derslere düzenli katılım göstermediği görülmüştür.\n\nBaşvuru sırasında tarafınızca onaylanan kurallar gereğince, öğrencilerimizin derslere düzenli ve zamanında devam etmeleri önem arz etmektedir.\n\nDevamsızlığın devam etmesi hâlinde öğrencimizin programa devam durumu yeniden değerlendirilecektir.\n\nGerekli hassasiyetin gösterilmesini rica eder, anlayışınız için teşekkür ederiz.\n\n*BİRLİKTE İYİLİK AKADEMİ*`;
    const removal = `🌿 *Kıymetli Velimiz,*\n\nDaha önce yapılan uyarılara rağmen öğrencimiz ${name} devamsızlığının devam ettiği tespit edilmiştir.\n\nBaşvuru sırasında kabul edilen devam şartları gereğince, öğrencimizin eğitim programındaki kaydı devamsızlık nedeniyle silinmiştir.\n\nBilginize sunar, anlayışınız için teşekkür ederiz.\n\n*BİRLİKTE İYİLİK AKADEMİ*`;
    const target = whatsappPhone(phone);
    if (!target) {
      toast('Velinin geçerli telefon numarası bulunamadı.', 'error');
      return;
    }
    const message = type === 'removal' ? removal : warning;
    window.open(`https://api.whatsapp.com/send/?phone=${target}&text=${encodeURIComponent(message)}&type=phone_number&app_absent=0`, '_blank', 'noopener');
  }

  function renderReportFilters() {
    const value = el('reportsTeacher').value;
    const attendanceTeachers = attendanceRecords.filter((item) => {
      const placement = placementOf(item.applicationId);
      return (item.applicationType || placement?.applicationType) === activeApplicationType;
    }).map((item) => ({ id: item.teacherId, name: item.teacherName })).filter((item) => item.id);
    const choices = [...scopedTeachers().map((teacher) => ({ id: teacher.id, name: teacher.name })), ...attendanceTeachers]
      .filter((teacher, index, list) => list.findIndex((item) => item.id === teacher.id) === index)
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    el('reportsTeacher').innerHTML = '<option value="">Tüm öğretmenler</option>' + choices
      .map((teacher) => `<option value="${escapeHtml(teacher.id)}">${escapeHtml(teacher.name)}</option>`).join('');
    el('reportsTeacher').value = choices.some((teacher) => teacher.id === value) ? value : '';
  }

  function reportRows(includeStatusFilter) {
    const from = el('reportsFrom').value;
    const requestedTo = el('reportsTo').value;
    const today = dateValue(new Date());
    const to = requestedTo && requestedTo < today ? requestedTo : today;
    const teacherId = el('reportsTeacher').value;
    const query = el('reportsSearch').value.trim().toLocaleLowerCase('tr-TR');
    const status = includeStatusFilter ? el('reportsStatus').value : '';
    if (!from || !to || from > to) return [];

    const saved = new Map(attendanceRecords.map((item) => [
      `${item.teacherId}|${item.applicationId}|${item.lessonDate}|${item.slot}`, item
    ]));
    const rows = [];
    const known = new Set();
    let date = from;
    let guard = 0;
    while (date <= to && guard < 370) {
      const day = dayForDate(date);
      if (day) {
        scopedPlacements().filter((placement) => !placement.startDate || placement.startDate <= date).forEach((placement) => {
          programScheduleForDate(placement, date).filter((entry) => entry.day === day).forEach((entry) => {
            const key = `${entry.teacherId}|${placement.applicationId}|${date}|${entry.slot}`;
            const record = saved.get(key);
            known.add(key);
            rows.push({
              teacherId: entry.teacherId, teacherName: entry.teacherName || teacherOf(entry.teacherId)?.name || 'Arşiv öğretmen',
              applicationId: placement.applicationId, applicationReference: placement.applicationReference,
              studentName: placement.studentName, applicationType: placement.applicationType,
              lessonDate: date, day, slot: entry.slot, lessonMode: entry.lessonMode,
              status: holidayForDate(date, placement.applicationType || activeApplicationType) ? 'tatil' : record?.status || 'eksik', note: record?.note || '',
              updatedAt: record?.updatedAt || ''
            });
          });
        });
      }
      date = addDays(date, 1);
      guard += 1;
    }
    attendanceRecords.forEach((record) => {
      if (record.lessonDate < from || record.lessonDate > to) return;
      const placement = placementOf(record.applicationId);
      if ((record.applicationType || placement?.applicationType) !== activeApplicationType) return;
      const key = `${record.teacherId}|${record.applicationId}|${record.lessonDate}|${record.slot}`;
      if (known.has(key)) return;
      const type = record.applicationType || placement?.applicationType || '';
      rows.push({ ...record, applicationType: type, status: holidayForDate(record.lessonDate, type) ? 'tatil' : record.status });
    });
    return rows.filter((row) => {
      const haystack = `${row.studentName || ''} ${row.applicationReference || ''} ${row.teacherName || ''}`.toLocaleLowerCase('tr-TR');
      return (!teacherId || row.teacherId === teacherId) && (!query || haystack.includes(query)) && (!status || row.status === status);
    });
  }

  // Resolve the first actual weekday in each version, without manufacturing
  // attendance rows for future lessons or reapplying a new teacher to past dates.
  function firstPlannedLesson(placement, teacherId, holidays) {
    let start = placement.startDate;
    if (!start) return null;
    const versions = (placement.programScheduleHistory || []).slice()
      .sort((a, b) => a.beforeDate.localeCompare(b.beforeDate));
    versions.push({ schedule: placement.schedule });
    for (const version of versions) {
      if (version.beforeDate && version.beforeDate <= start) continue;
      const weekday = new Date(`${start}T12:00:00`).getDay();
      let first = null;
      for (const entry of version.schedule || []) {
        if (teacherId && teacherId !== entry.teacherId) continue;
        const day = meta.weekdays.indexOf(entry.day) + 1;
        if (!day) continue;
        let date = addDays(start, (day - weekday + 7) % 7);
        while (holidays.has(date)) date = addDays(date, 7);
        if ((version.beforeDate && date >= version.beforeDate) || (entry.endDate && date > entry.endDate)) continue;
        if (!first || date < first.date) first = { date, entry };
      }
      if (first) return first;
      start = version.beforeDate;
    }
    return null;
  }

  function includeUpcomingStudents(groups) {
    const today = dateValue(new Date());
    if (activeApplicationType !== 'yuz-yuze' || el('reportsFrom').value > today || el('reportsTo').value < today) return;
    const teacherId = el('reportsTeacher').value;
    const query = el('reportsSearch').value.trim().toLocaleLowerCase('tr-TR');
    const holidays = new Set(holidayRecords.filter((item) => item.applicationType === activeApplicationType)
      .map((item) => item.lessonDate));
    for (const placement of scopedPlacements()) {
      const { applicationId, studentName: name, applicationReference: reference } = placement;
      if (groups.has(applicationId)) continue;
      const first = firstPlannedLesson(placement, teacherId, holidays);
      if (!first || first.date <= today) continue;
      const teacher = first.entry.teacherName || teacherOf(first.entry.teacherId)?.name || '';
      if (query && !`${name || ''} ${reference || ''} ${teacher}`.toLocaleLowerCase('tr-TR').includes(query)) continue;
      groups.set(applicationId, { applicationId, name: name || 'İsimsiz öğrenci', reference: reference || '', first });
    }
  }

  function renderReports() {
    renderHolidayControls();
    if (!el('reportsFrom').value || !el('reportsTo').value) {
      const range = thisWeekRange();
      el('reportsFrom').value = range.from;
      el('reportsTo').value = range.to;
    }
    const all = reportRows(false);
    const active = all.filter((row) => row.status !== 'tatil');
    const holidays = all.length - active.length;
    el('reportsHolidaySummary').textContent = holidays ? `${holidays} tatil dersi oranlara dahil edilmedi.` : '';
    const filtered = reportRows(true).sort((a, b) => b.lessonDate.localeCompare(a.lessonDate) ||
      rangeMinutes(a.slot).start - rangeMinutes(b.slot).start);
    const completed = active.filter((row) => row.status !== 'eksik');
    const present = all.filter((row) => row.status === 'katildi').length;
    const missing = all.filter((row) => row.status === 'eksik');
    const absent = all.filter((row) => row.status === 'gelmedi').length;
    const excused = all.filter((row) => row.status === 'mazeretli').length;
    const completionRate = active.length ? Math.round(completed.length / active.length * 100) : 0;
    const attendanceRate = completed.length ? Math.round(present / completed.length * 100) : 0;
    el('reportsExpected').textContent = active.length;
    el('reportsCompleted').textContent = completed.length;
    el('reportsPresent').textContent = present;
    el('reportsMissing').textContent = missing.length;
    el('reportsCompletionText').textContent = active.length ? `%${completionRate} tamamlama` : 'Hesaplanacak ders yok';
    el('reportsAttendanceText').textContent = completed.length ? `%${attendanceRate} katılım` : 'Katılım verisi yok';
    el('reportsProgressValue').textContent = active.length ? `%${completionRate}` : '—';
    el('reportsProgressBar').style.transform = `scaleX(${completionRate / 100})`;
    el('reportsDonutTotal').textContent = `${active.length} ders`;
    el('reportsDonutRate').textContent = completed.length ? `%${attendanceRate}` : '—';
    el('reportsDonutRate').parentElement.parentElement.setAttribute('aria-label',
      `Yoklama dağılımı: ${present} katıldı, ${absent} gelmedi, ${excused} mazeretli, ${missing.length} bekliyor.`);
    el('reportsDonutPresent').textContent = present;
    el('reportsDonutAbsent').textContent = absent;
    el('reportsDonutExcused').textContent = excused;
    el('reportsDonutPending').textContent = missing.length;
    let donutOffset = 0;
    [['reportsDonutPresentArc', present], ['reportsDonutAbsentArc', absent],
      ['reportsDonutExcusedArc', excused], ['reportsDonutPendingArc', missing.length]].forEach(([id, count]) => {
      const share = active.length ? count / active.length * 100 : 0;
      el(id).style.strokeDasharray = `${share} ${100 - share}`;
      el(id).style.strokeDashoffset = `${-donutOffset}`;
      donutOffset += share;
    });
    const grouped = new Map();
    active.forEach((row) => {
      const key = row.teacherId || row.teacherName;
      if (!grouped.has(key)) grouped.set(key, { id: row.teacherId, name: row.teacherName || 'Arşiv öğretmen', expected: 0, completed: 0, present: 0 });
      const group = grouped.get(key);
      group.expected += 1;
      if (row.status !== 'eksik') group.completed += 1;
      if (row.status === 'katildi') group.present += 1;
    });
    const teacherRows = [...grouped.values()].sort((a, b) => b.expected - a.expected || a.name.localeCompare(b.name, 'tr'));
    el('reportsTeacherResult').textContent = `${teacherRows.length} öğretmen`;
    el('reportsTeacherSummary').innerHTML = teacherRows.length ? teacherRows.map((teacher) => {
      const rate = teacher.expected ? Math.round(teacher.completed / teacher.expected * 100) : 0;
      return `<article class="report-teacher-row"><div class="report-teacher-name"><span class="teacher-avatar">${escapeHtml(teacher.name.charAt(0).toLocaleUpperCase('tr-TR'))}</span><span><strong>${escapeHtml(teacher.name)}</strong><small>${teacher.completed}/${teacher.expected} yoklama · ${teacher.present} katılım</small></span></div><strong>%${rate}</strong><span class="report-mini-meter"><i style="--value:${rate}%"></i></span></article>`;
    }).join('') : '<div class="report-empty">Bu aralıkta planlanmış ders bulunmuyor.</div>';

    el('reportsMissingResult').textContent = `${missing.length} kayıt`;
    el('reportsMissingList').innerHTML = missing.length ? missing.slice(0, 40).map((row) => {
      const date = new Date(`${row.lessonDate}T12:00:00`);
      return `<article class="report-missing-row"><span class="report-missing-date"><strong>${date.getDate()}</strong>${new Intl.DateTimeFormat('tr-TR', { month: 'short' }).format(date)}</span><span class="report-missing-copy"><strong>${escapeHtml(row.studentName)}</strong><small>${escapeHtml(row.teacherName)} · ${escapeHtml(labels.days[row.day] || row.day)}</small></span><time>${escapeHtml(row.slot)}</time></article>`;
    }).join('') : '<div class="report-empty">Harika—seçilen aralıkta eksik yoklama yok.</div>';

    const streaks = consecutiveAbsenceCounts();
    const studentGroups = new Map();
    active.forEach((row) => {
      const key = row.applicationId || `${row.studentName}|${row.applicationReference}`;
      if (!studentGroups.has(key)) studentGroups.set(key, {
        applicationId: row.applicationId, name: row.studentName || 'İsimsiz öğrenci', reference: row.applicationReference || '',
        expected: 0, attended: 0, marked: 0, absent: 0, excused: 0
      });
      const group = studentGroups.get(key);
      group.expected += 1;
      if (row.status === 'katildi') { group.attended += 1; group.marked += 1; }
      if (row.status === 'gelmedi') { group.absent += 1; group.marked += 1; }
      if (row.status === 'mazeretli') { group.excused += 1; group.marked += 1; }
    });
    // Only the student list includes upcoming assignments. Totals, exports,
    // absence messages and missing attendance still use elapsed lessons only.
    includeUpcomingStudents(studentGroups);
    const studentRows = [...studentGroups.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    el('reportsStudentResult').textContent = studentRows.length;
    el('reportsStudentResultLabel').textContent = `${studentRows.length} öğrenci`;
    el('reportsStudentTableBody').innerHTML = studentRows.length ? studentRows.map((student) => {
      const application = applications.find((item) => item.id === student.applicationId);
      const identity = `<td><span class="student-name-with-info"><span class="app-student">${escapeHtml(student.name)}</span>${application ? studentInfoButton(application.id, student.name) : ''}</span><span class="app-ref">${escapeHtml(student.reference)}</span></td>`;
      if (student.first) {
        const { date, entry } = student.first;
        const firstDate = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' })
          .format(new Date(`${date}T12:00:00`));
        return `<tr>${identity}
          <td><span class="report-status report-status-eksik">Henüz başlamadı</span></td>
          <td><strong>İlk ders <time datetime="${escapeHtml(date)}">${escapeHtml(firstDate)}</time></strong>
            <span class="app-ref">${escapeHtml(labels.type[entry.lessonMode || 'yuz-yuze'])} · ${escapeHtml(entry.slot)}</span></td>
          <td><span class="report-no-action">İşlem gerekmiyor</span></td></tr>`;
      }
      const rate = student.marked ? Math.round(student.attended / student.marked * 100) : 0;
      const streak = streaks.get(`${student.applicationId}|${student.name}`) || 0;
      const phone = whatsappPhone(guardianPhoneFor(application || {}));
      const action = student.absent ? `<div class="report-followup-actions"><button type="button" class="report-message-button ${streak >= 3 ? 'is-removal' : ''}" data-attendance-message="${streak >= 3 ? 'removal' : 'warning'}" data-student-name="${escapeHtml(student.name)}" data-guardian-phone="${escapeHtml(guardianPhoneFor(application || {}))}" ${phone ? '' : 'disabled'}>${streak >= 3 ? 'Kayıt Silme Mesajı' : 'Uyarı Mesajı'}</button><label class="report-sent-toggle ${application?.warningMessageSentAt ? 'is-sent' : ''}" title="WhatsApp'ta mesajı gönderdikten sonra işaretleyin"><input type="checkbox" data-warning-sent data-application-id="${escapeHtml(student.applicationId)}" data-application-created-at="${escapeHtml(application?.createdAt || '')}" aria-label="${escapeHtml(student.name)} için uyarı mesajını gönderildi olarak işaretle" ${application?.warningMessageSentAt ? 'checked' : ''}><span class="report-sent-check" aria-hidden="true">✓</span><span>${application?.warningMessageSentAt ? 'Mesaj gönderildi' : 'Gönderildi olarak işaretle'}</span></label></div>` : '<span class="report-no-action">İşlem gerekmiyor</span>';
      return `<tr>${identity}
        <td><div class="report-attendance-rate"><strong>%${rate}</strong><span>${student.attended}/${student.marked} katılım</span></div><span class="report-mini-meter"><i style="--value:${rate}%"></i></span></td>
        <td><span class="report-student-counts"><b>${student.attended} katıldı</b><b>${student.absent} gelmedi</b><b>${student.excused} mazeretli</b></span></td>
        <td><div class="report-student-action">${action}${streak ? `<small>Son ${streak} planlı ders üst üste devamsız</small>` : student.absent ? '<small>Seçili aralıkta devamsızlık var</small>' : ''}</div></td></tr>`;
    }).join('') : '<tr><td colspan="4" class="apps-empty">Bu aralıkta öğrenci yoklama verisi bulunamadı.</td></tr>';

    el('reportsResultCount').textContent = `${filtered.length} kayıt`;
    el('reportsTableBody').innerHTML = filtered.length ? filtered.map((row) => {
      const today = dateValue(new Date());
      const editable = row.status !== 'tatil' && row.lessonDate <= today && row.lessonDate >= addDays(today, -120);
      const statusControl = editable
        ? `<select class="report-status-select" data-attendance-edit data-previous="${escapeHtml(row.status)}" data-teacher-id="${escapeHtml(row.teacherId)}" data-application-id="${escapeHtml(row.applicationId)}" data-date="${escapeHtml(row.lessonDate)}" data-slot="${escapeHtml(row.slot)}" aria-label="${escapeHtml(row.studentName)} yoklama durumu"><option value="eksik" ${row.status === 'eksik' ? 'selected' : ''}>Yoklama bekliyor</option><option value="katildi" ${row.status === 'katildi' ? 'selected' : ''}>Katıldı</option><option value="gelmedi" ${row.status === 'gelmedi' ? 'selected' : ''}>Gelmedi</option><option value="mazeretli" ${row.status === 'mazeretli' ? 'selected' : ''}>Mazeretli</option></select>`
        : `<span class="report-status report-status-${escapeHtml(row.status)}">${escapeHtml(labels.attendance[row.status] || row.status)}</span>`;
      return `<tr>
      <td>${escapeHtml(formatDate(`${row.lessonDate}T12:00:00`, false))}</td><td>${escapeHtml(row.teacherName)}</td>
      <td><span class="student-name-with-info"><span class="app-student">${escapeHtml(row.studentName)}</span>${applications.some((item) => item.id === row.applicationId) ? studentInfoButton(row.applicationId, row.studentName) : ''}</span><span class="app-ref">${escapeHtml(row.applicationReference)}</span></td>
      <td>${escapeHtml(row.slot)}</td><td>${escapeHtml(labels.type[row.lessonMode || row.applicationType] || row.applicationType)}</td>
      <td>${statusControl}</td><td>${escapeHtml(row.note || '—')}</td>
    </tr>`;
    }).join('') : '<tr><td colspan="7" class="apps-empty">Filtrelerle eşleşen yoklama kaydı bulunamadı.</td></tr>';
  }

  function switchReportView(view, updateRoute = true) {
    activeReportView = view === 'students' ? 'students' : 'overview';
    const showStudents = activeReportView === 'students';
    el('reportsOverviewView').hidden = showStudents;
    el('reportsStudentView').hidden = !showStudents;
    document.querySelectorAll('[data-report-view]').forEach((button) => {
      const active = button.dataset.reportView === activeReportView;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    if (updateRoute) syncWorkspaceRoute();
  }

  async function updateAttendanceFromReport(select) {
    const previous = select.dataset.previous || select.value;
    select.disabled = true;
    try {
      await api('POST', {
        action: 'attendance-admin-save', date: select.dataset.date, teacherId: select.dataset.teacherId,
        applicationId: select.dataset.applicationId, slot: select.dataset.slot, status: select.value
      });
      await load(true);
      toast('Yoklama durumu güncellendi.');
    } catch (error) {
      select.value = previous;
      select.disabled = false;
      toast(error.message, 'error');
    }
  }

  async function updateWarningMessageStatus(input) {
    const application = applications.find((item) => item.id === input.dataset.applicationId);
    if (!application) return;
    const sent = input.checked;
    input.disabled = true;
    try {
      const result = await api('POST', {
        action: 'attendance-warning-message-update', applicationId: application.id,
        applicationCreatedAt: application.createdAt, sent
      });
      if (result.data.sent) {
        application.warningMessageSentAt = result.data.sentAt;
        application.warningMessageSentBy = result.data.sentBy;
      } else {
        delete application.warningMessageSentAt;
        delete application.warningMessageSentBy;
      }
      renderReports();
      toast(sent ? 'Uyarı mesajı gönderildi olarak işaretlendi.' : 'Gönderildi işareti kaldırıldı.');
    } catch (error) {
      input.checked = !sent;
      input.disabled = false;
      toast(error.message, 'error');
    }
  }

  async function load(force) {
    if (loaded && !force) {
      renderStats(); renderTeacherFilter(); renderProgramFilters(); renderTable(); renderTeacherGrid(); renderProgram(); renderReportFilters(); renderReports();
      return;
    }
    el('appsTableBody').innerHTML = '<tr><td colspan="9"><div class="apps-loading"><span class="spin"></span>Şifreli kayıtlar açılıyor...</div></td></tr>';
    el('appsNotice').innerHTML = '';
    try {
      const result = await api('GET');
      applications = Array.isArray(result.data) ? result.data : [];
      teachers = Array.isArray(result.teachers) ? result.teachers : [];
      placements = Array.isArray(result.placements) ? result.placements : [];
      attendanceRecords = Array.isArray(result.attendance) ? result.attendance : [];
      holidayRecords = Array.isArray(result.holidays) ? result.holidays : [];
      meta = result.meta?.weekdays && result.meta?.timeSlots
        ? { ...fallbackMeta, ...result.meta, onlineTimeSlots: result.meta.onlineTimeSlots || fallbackMeta.onlineTimeSlots }
        : fallbackMeta;
      loaded = true;
      renderStats(); renderTeacherFilter(); renderProgramFilters(); renderTable(); renderTeacherGrid(); renderProgram(); renderReportFilters(); renderReports();
      if (force) toast('Başvurular ve ders planı güncellendi.');
      return true;
    } catch (error) {
      el('appsTableBody').innerHTML = `<tr><td colspan="9" class="apps-empty">${escapeHtml(error.message)}</td></tr>`;
      el('appsNotice').innerHTML = `<div class="notice err">${escapeHtml(error.message)}</div>`;
      return false;
    }
  }

  function detail(label, value, wide) {
    return `<div class="apps-detail${wide ? ' is-wide' : ''}"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value || 'Belirtilmedi')}</dd></div>`;
  }

  function studentInfoButton(id, name) {
    return `<button type="button" class="student-info-button" data-student-info-id="${escapeHtml(id)}" aria-label="${escapeHtml(name)} bilgileri ve işlem geçmişi" title="Bilgi ve işlem geçmişi"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle class="info-dot" cx="12" cy="7" r="1"/></svg></button>`;
  }

  function historyPlacement(snapshot) {
    if (!snapshot) return 'Atama yok';
    if (snapshot.teacherId) return snapshot.teacherName || 'Öğretmen';
    const groups = new Map();
    (snapshot.schedule || []).forEach((entry) => {
      const key = `${entry.teacherName || 'Öğretmen'} · ${entry.slot}${entry.extra ? ` · Ek ders · ${labels.type[entry.lessonMode]}${entry.endDate ? ` · Son gün ${formatNumericDate(entry.endDate)}` : ''}` : ''}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(labels.days[entry.day] || entry.day);
    });
    return [...groups].map(([key, days]) => `${days.join(', ')} · ${key}`).join('\n') +
      (snapshot.startDate ? `\nBaşlangıç: ${formatNumericDate(snapshot.startDate)}` : '');
  }

  function renderHistoryEvent(entry) {
    const titles = {
      'application-created': 'Başvuru alındı', 'demo-created': 'Test başvurusu oluşturuldu',
      'placement-created': 'Öğretmen atandı', 'placement-changed': 'Atama değiştirildi',
      'placement-removed': 'Atama kaldırıldı', 'legacy-placement': 'Eski arşivdeki son atama kaydı',
      'status-changed': 'Başvuru durumu değiştirildi', 'admin-note-changed': 'Yönetici notu güncellendi',
      'guardian-message-marked': entry.sent ? 'Veli mesajı gönderildi olarak işaretlendi' : 'Veli mesajı gönderildi işareti kaldırıldı',
      'warning-message-marked': entry.sent ? 'Uyarı mesajı gönderildi olarak işaretlendi' : 'Uyarı mesajı gönderildi işareti kaldırıldı'
    };
    let content = '';
    if (entry.type === 'status-changed') {
      content = `<p class="student-history-status">${escapeHtml(labels.status[entry.before] || entry.before)} <span aria-label="yerine">→</span> <strong>${escapeHtml(labels.status[entry.after] || entry.after)}</strong></p>`;
    } else if (entry.type === 'admin-note-changed') {
      content = `<div class="student-history-change"><div><small>Önce</small><p>${escapeHtml(entry.before || 'Not yok')}</p></div><div><small>Sonra</small><p>${escapeHtml(entry.after || 'Not kaldırıldı')}</p></div></div>`;
    } else if (['placement-created', 'placement-changed', 'placement-removed', 'legacy-placement'].includes(entry.type)) {
      content = `<div class="student-history-change">${entry.before ? `<div><small>Önce</small><p>${escapeHtml(historyPlacement(entry.before))}</p></div>` : ''}<div><small>${entry.legacy ? 'Arşivde görünen program' : 'Sonra'}</small><p>${escapeHtml(historyPlacement(entry.after))}</p></div></div>`;
    }
    const date = new Date(entry.at);
    const timestamp = Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('tr-TR', {
      dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul'
    }).format(date) : 'Tarih belirtilmemiş';
    return `<li class="student-history-event${entry.legacy ? ' is-legacy' : ''}"><div class="student-history-meta"><time>${escapeHtml(timestamp)}</time><span>${escapeHtml(entry.actor || 'Sistem')}</span></div><h4>${escapeHtml(titles[entry.type] || 'Kayıt güncellendi')}</h4>${content}${entry.legacy ? '<small class="student-history-legacy">Mevcut eski kayıttan alınmıştır; ayrıntılı işlem geçmişi değildir.</small>' : ''}</li>`;
  }

  async function openStudentInfo(id) {
    const item = applications.find((record) => record.id === id);
    if (!item) { toast('Öğrenci kaydı bulunamadı. Listeyi yenileyin.', 'error'); return; }
    infoStudentId = id;
    const request = ++infoRequest;
    el('studentInfoTitle').textContent = item.studentName;
    el('studentInfoReference').textContent = item.reference || '';
    el('studentInfoBody').innerHTML = '<div class="apps-loading" role="status"><span class="spin"></span>Bilgiler ve işlem geçmişi yükleniyor…</div>';
    const dialog = el('studentInfoDialog');
    if (!dialog.open) dialog.showModal();
    try {
      const result = await api('POST', { action: 'application-info', applicationId: id, applicationCreatedAt: item.createdAt });
      if (request !== infoRequest || !dialog.open) return;
      const { application, placement, history } = result.data;
      el('studentInfoBody').innerHTML = `<section class="student-info-overview" aria-label="Öğrenci özeti"><span class="app-status app-status-${escapeHtml(application.status)}">${escapeHtml(labels.status[application.status] || application.status)}</span><dl class="apps-detail-grid">
        ${detail('Eğitim', labels.type[application.applicationType])}${detail('Sınıf', application.grade ? `${application.grade}. sınıf` : '')}
        ${detail('Okul', application.school)}${detail('Seviye', labels.level[application.quranLevel])}
        ${detail('Veli', application.guardianName)}${detail('Veli telefonu', formatPhone(application.guardianPhone))}
        ${detail('Güncel atama', historyPlacement(placement), true)}
        ${detail('Talep edilen saatler', (application.availabilitySlots || application.availabilityRanges || []).join(', '), true)}
      </dl></section><section class="student-history-section"><div class="student-history-heading"><h3>İşlem geçmişi</h3><span>${history.length} kayıt</span></div><p class="student-history-hint">Tarihler Türkiye saatidir. Eski arşivlerde yalnızca kayıtlı bilgiler gösterilir; yeni işlemler değişiklik ayrıntılarıyla tutulur.</p><ol class="student-history-list">${history.map(renderHistoryEvent).join('')}</ol></section>`;
    } catch (error) {
      if (request !== infoRequest || !dialog.open) return;
      el('studentInfoBody').innerHTML = `<div class="student-info-error" role="alert"><p>${escapeHtml(error.message)}</p><button type="button" class="btn btn-gray" id="studentInfoRetry">Tekrar dene</button></div>`;
      el('studentInfoRetry').addEventListener('click', () => openStudentInfo(id));
    }
  }

  function closeStudentInfo() { infoRequest += 1; el('studentInfoDialog').close(); }

  function occupiedBy(applicationId, teacherId, day, slot) {
    if (!teacherId || !slot || slot === FLEXIBLE_SLOT) return null;
    const from = [dateValue(new Date()), el('appsStartDate').value].sort().at(-1);
    const end = draftSchedule[day]?.endDate;
    return placements.find((placement) => placement.applicationId !== applicationId &&
      placement.schedule?.some((entry) => entry.teacherId === teacherId && entry.day === day &&
        (!end || !placement.startDate || end >= placement.startDate) &&
        (!entry.endDate || entry.endDate >= from) && slotsOverlap(slot, entry.slot)));
  }

  function slotsOverlap(left, right) {
    const a = rangeMinutes(left), b = rangeMinutes(right);
    return a.start < b.end && b.start < a.end;
  }

  function extraControls(day, draft) {
    const flexible = draft.slot === FLEXIBLE_SLOT;
    return `<div class="extra-options">
      <label><span>Ders şekli</span><select data-extra-mode="${day}">
        <option value="online" ${draft.lessonMode === 'online' ? 'selected' : ''}>Online</option>
        <option value="yuz-yuze" ${draft.lessonMode === 'yuz-yuze' ? 'selected' : ''}>Yüz yüze</option>
      </select></label>
      <label><span>Son gün (isteğe bağlı)</span><input type="date" data-extra-end="${day}" value="${escapeHtml(draft.endDate || '')}"></label>
      ${flexible ? '' : `<label><span>Başlangıç saati</span><input type="time" data-extra-start="${day}" value="${escapeHtml(draft.from || '')}"></label>
      <label><span>Bitiş saati</span><input type="time" data-extra-finish="${day}" value="${escapeHtml(draft.to || '')}"></label>`}
      <small>${flexible ? 'Saati serbest dersler yoklamada günün sonunda listelenir.' : 'Ek ders saatleri başvuru formunda görünmez.'} Ders şeklini değiştirip “Ders planını kaydet”e dokunun.</small>
    </div>`;
  }

  function eligibleTeachers(item, day, currentId) {
    const expectedGender = item.gender === 'kiz' ? 'kadin' : 'erkek';
    return teachers.filter((teacher) => (teacher.active || teacher.id === currentId) &&
      teacher.gender === expectedGender && teacher.modes.includes(item.applicationType) && teacher.days.includes(day));
  }

  function renderScheduleRows(item) {
    el('appsScheduleRows').innerHTML = meta.weekdays.map((day, index) => {
      const draft = draftSchedule[day] || { teacherId: '', slot: '' };
      const availableSlots = draft.extra ? [] : teacherSlots(draft.teacherId);
      const eligible = eligibleTeachers(item, day, draft.teacherId);
      const teacherOptions = eligible.map((teacher) => `<option value="${escapeHtml(teacher.id)}" ${teacher.id === draft.teacherId ? 'selected' : ''}>${escapeHtml(teacher.name)}${teacher.active ? '' : ' · Pasif'}</option>`).join('');
      const slotOptions = availableSlots.map((slot) => {
        const conflict = occupiedBy(item.id, draft.teacherId, day, slot);
        const suffix = conflict ? ` · Dolu: ${conflict.studentName || conflict.applicationReference}` : '';
        return `<option value="${escapeHtml(slot)}" ${slot === draft.slot ? 'selected' : ''} ${conflict ? 'disabled' : ''}>${escapeHtml(slot + suffix)}</option>`;
      }).join('');
      const timeControl = draft.extra ? `<select data-extra-time="${day}">
        <option value="free" ${draft.slot === FLEXIBLE_SLOT ? 'selected' : ''}>Saati serbest</option>
        <option value="fixed" ${draft.slot !== FLEXIBLE_SLOT ? 'selected' : ''}>Sabit saat</option>
      </select>` : `<select data-schedule-slot="${day}" ${draft.teacherId ? '' : 'disabled'}><option value="">Saat seç</option>${slotOptions}</select>`;
      return `<div class="schedule-row" style="--day-index:${index}">
        <div class="schedule-day"><span>${index + 1}</span><strong>${labels.days[day]}</strong></div>
        <label><span>Öğretmen</span><select data-schedule-teacher="${day}"><option value="">Öğretmen seç</option>${teacherOptions}</select></label>
        <label><span>${draft.extra ? 'Ek ders saati' : 'Saat'}</span>${timeControl}</label>
        <button type="button" class="extra-toggle" data-extra-toggle="${day}" aria-pressed="${!!draft.extra}" aria-label="${labels.days[day]} · ${draft.extra ? 'Normal derse dön' : 'Ek ders'}">${draft.extra ? 'Normal derse dön' : '＋ Ek ders'}</button>
        <span class="schedule-check" aria-hidden="true">—</span>
        ${draft.extra ? extraControls(day, draft) : ''}
      </div>`;
    }).join('');
    updateAssignmentFeedback(item);
  }

  function dayIssue(item, day) {
    const row = draftSchedule[day];
    if (!row || (!row.extra && !row.teacherId && !row.slot)) return '';
    if (!row.teacherId || !row.slot) return 'Öğretmen ve ders saatini seçin.';
    if (row.extra && row.endDate && row.endDate < el('appsStartDate').value) return 'Son gün başlangıçtan önce olamaz.';
    if (row.extra && row.slot !== FLEXIBLE_SLOT && row.to <= row.from) return 'Bitiş saati başlangıçtan sonra olmalı.';
    if (row.endDate && row.endDate < dateValue(new Date())) return '';
    return occupiedBy(item.id, row.teacherId, day, row.slot) ? 'Bu saat başka bir dersle çakışıyor.' : '';
  }

  function updateAssignmentFeedback(item) {
    let completeCount = 0, message = '';
    const rows = el('appsScheduleRows').children;
    meta.weekdays.forEach((day, index) => {
      const issue = dayIssue(item, day);
      const complete = draftSchedule[day]?.teacherId && !issue;
      if (complete) completeCount++;
      if (issue && !message) message = `${labels.days[day]} · ${issue}`;
      rows[index].classList.toggle('is-complete', Boolean(complete));
      rows[index].querySelector('.schedule-check').textContent = complete ? '✓' : '—';
    });
    const feedback = el('appsAssignmentFeedback');
    const ready = completeCount > 0 && !message;
    feedback.className = `assignment-feedback ${ready ? 'is-ready' : message ? 'is-error' : ''}`;
    const hint = message || (completeCount ? 'Program kaydedilmeye hazır.' : 'Bir veya daha fazla ders günü seçin.');
    feedback.innerHTML = `<span class="assignment-meter"><i style="--progress:${completeCount * 20}%"></i></span><strong>${completeCount} gün seçildi</strong><span>${hint}</span>`;
  }

  function openDetail(id) {
    const item = applications.find((record) => record.id === id);
    if (!item) return;
    const isNewOnline = item.applicationVersion === 'online-2026-09';
    const isOnline = item.applicationType === 'online';
    selectedId = id;
    const placement = placementOf(id);
    draftSchedule = Object.fromEntries(meta.weekdays.map((day) => {
      const entry = placement?.schedule?.find((row) => row.day === day);
      const [from, to] = entry?.slot === FLEXIBLE_SLOT ? [] : (entry?.slot || '').split('-');
      return [day, { teacherId: entry?.teacherId || '', slot: entry?.slot || '',
        ...(entry?.extra ? { extra: true, lessonMode: entry.lessonMode, endDate: entry.endDate, from, to } : {}) }];
    }));
    el('appsModalTitle').textContent = item.studentName;
    el('appsModalReference').textContent = `${item.reference} · ${formatDate(item.createdAt, true)}`;
    el('appsModalDetails').innerHTML = isNewOnline ? `
      <section class="apps-detail-section"><h3>Öğrenci bilgileri</h3><dl class="apps-detail-grid">
        ${detail('Doğum tarihi', formatDate(`${item.birthDate}T00:00:00`, false))}${detail('Cinsiyet', labels.gender[item.gender])}
        ${detail('Sınıf', `${item.grade}. sınıf`)}${detail('Kur’an seviyesi', labels.level[item.quranLevel])}
      </dl></section>
      <section class="apps-detail-section"><h3>Veli ve iletişim</h3><dl class="apps-detail-grid">
        ${detail('Veli', item.guardianName || item.motherName)}${detail('Yakınlık', labels.relation[item.guardianRelation] || 'Belirtilmedi')}
        ${detail('Veli telefonu', formatPhone(item.guardianPhone || item.motherPhone))}${detail('İkinci veli', item.secondGuardianName || item.fatherName)}
        ${detail('İkinci veli telefonu', formatPhone(item.secondGuardianPhone || item.fatherPhone))}${detail('Öğrenci telefonu', formatPhone(item.studentPhone))}
        ${detail('İl', item.province)}${detail('İlçe', item.district)}
      </dl></section>
      <section class="apps-detail-section"><h3>Online eğitim tercihleri</h3><dl class="apps-detail-grid">
        ${detail('Başvuru türü', 'Online eğitim')}${detail('Daha önce eğitim aldı', labels.previous[item.previousTraining])}
        ${detail('Önceki program', item.previousTrainingDetail)}${detail('Bizi nereden duydu', `${labels.referral[item.referralSource] || item.referralSource || 'Belirtilmedi'}${item.referralOther ? ` · ${item.referralOther}` : ''}`)}
        ${detail('Öğrencinin seçtiği saat aralıkları', (item.availabilityRanges || []).join(', '), true)}
      </dl></section>
      <section class="apps-detail-section"><h3>Onaylar</h3><dl class="apps-detail-grid">
        ${detail('KVKK bilgilendirmesi', item.consents?.privacyAcknowledged ? 'Okundu' : 'Eksik')}
        ${detail('Online hizmet şartları', item.consents?.termsAccepted ? 'Kabul edildi' : 'Eksik')}
      </dl></section>` : `
      <section class="apps-detail-section"><h3>Öğrenci bilgileri</h3><dl class="apps-detail-grid">
        ${detail('T.C. kimlik numarası', item.tckn)}${detail('Doğum tarihi', formatDate(`${item.birthDate}T00:00:00`, false))}
        ${detail('Cinsiyet', labels.gender[item.gender])}${detail('Sınıf', `${item.grade}. sınıf`)}${detail('Okul', item.school, true)}
      </dl></section>
      <section class="apps-detail-section"><h3>Veli ve iletişim</h3><dl class="apps-detail-grid">
        ${detail('Veli', item.guardianName)}${detail('Yakınlık', labels.relation[item.guardianRelation])}
        ${detail('Veli telefonu', formatPhone(item.guardianPhone))}${detail('Öğrenci telefonu', formatPhone(item.studentPhone))}
        ${detail('İkinci veli', item.secondGuardianName)}${detail('İkinci veli telefonu', formatPhone(item.secondGuardianPhone))}
        ${detail('İl', item.province)}${detail('İlçe', item.district)}${detail('Açık adres', item.address, true)}
      </dl></section>
      <section class="apps-detail-section"><h3>Eğitim bilgileri</h3><dl class="apps-detail-grid">
        ${detail('Başvuru türü', labels.type[item.applicationType])}${detail('Kur’an seviyesi', labels.level[item.quranLevel])}
        ${detail('Daha önce eğitim aldı', labels.previous[item.previousTraining])}${detail('Önceki program', item.previousTrainingDetail)}
        ${detail('Öğrencinin seçtiği müsait saatler', (item.availabilitySlots || []).join(', '), true)}${detail('Veli notu', item.notes, true)}
      </dl></section>
      <section class="apps-detail-section"><h3>Onaylar</h3><dl class="apps-detail-grid">
        ${detail('Program kuralları', item.consents?.rulesAccepted ? 'Kabul edildi' : 'Eksik')}
        ${detail('KVKK bilgilendirmesi', item.consents?.privacyAcknowledged ? 'Okundu' : 'Eksik')}
        ${detail('Hizmet şartları', item.consents?.termsAccepted ? 'Kabul edildi' : 'Eksik')}
        ${detail('Görsel paylaşımı', labels.media[item.consents?.mediaConsent])}
      </dl></section>`;
    const availability = isNewOnline ? (item.availabilityRanges || []) :
      (Array.isArray(item.availabilitySlots) && item.availabilitySlots.length ? item.availabilitySlots : meta.timeSlots);
    el('appsAvailability').innerHTML = availability.map((slot) => `<span>${escapeHtml(slot)}</span>`).join('');
    el('onlineTeacherAssignment').hidden = !isOnline;
    el('faceToFaceAssignment').hidden = isOnline;
    const assignedTeacherId = placement?.teacherId || placement?.schedule?.[0]?.teacherId || '';
    el('appsOnlineTeacher').innerHTML = '<option value="">Öğretmen seçin</option>' + teachers
      .filter((teacher) => (teacher.active || teacher.id === assignedTeacherId) && teacher.gender === (item.gender === 'kiz' ? 'kadin' : 'erkek') && teacher.modes.includes('online'))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'))
      .map((teacher) => `<option value="${escapeHtml(teacher.id)}" ${teacher.id === assignedTeacherId ? 'selected' : ''}>${escapeHtml(teacher.name)}${teacher.active ? '' : ' · Pasif'}</option>`).join('');
    el('appsAssignmentSection').hidden = false;
    el('appsAssignmentSection').querySelector('.apps-eyebrow').textContent = isOnline ? 'Öğretmen ataması' : 'Haftalık yerleştirme';
    el('appsAssignmentSection').querySelector('.assignment-title h3').textContent = isOnline ? 'Öğrenciye öğretmen ata' : 'Öğretmen ve saat planı';
    el('appsStartDate').value = isOnline ? '' : placement?.startDate || '';
    el('appsAssignmentState').textContent = placement ? (isOnline ? 'Öğretmen atandı' : 'Plan kaydedildi') : 'Atama yapılmadı';
    el('appsAssignmentState').className = `assignment-state ${placement ? 'is-ready' : ''}`;
    el('appsRemoveAssignment').hidden = !placement;
    if (isOnline) {
      const teacher = teacherOf(assignedTeacherId);
      el('appsAssignmentFeedback').className = `assignment-feedback ${teacher ? 'is-ready' : ''}`;
      el('appsAssignmentFeedback').innerHTML = teacher ? `<strong>${escapeHtml(teacher.name)} öğrenciye atanmış.</strong><span>Atamayı değiştirebilir veya olduğu gibi bırakabilirsiniz.</span>` : '<span>Öğrenciye atanacak öğretmeni seçin.</span>';
    } else renderScheduleRows(item);
    el('appsReviewStatus').value = item.status || 'yeni';
    el('appsAdminNote').value = item.adminNote || '';
    el('appsDeleteApplication').disabled = false;
    el('appsDeleteApplication').textContent = 'Öğrenciyi sil';
    el('appsModalNotice').textContent = '';
    const dialog = el('appsDialog');
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  }

  function closeDetail() {
    const dialog = el('appsDialog');
    if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open');
    selectedId = '';
  }

  async function saveAssignment() {
    const item = applications.find((record) => record.id === selectedId);
    if (!item) return;
    if (item.applicationType === 'online') return saveOnlineTeacherAssignment(item);
    const invalidDay = meta.weekdays.find((day) => dayIssue(item, day));
    if (invalidDay) return toast(`${labels.days[invalidDay]} · ${dayIssue(item, invalidDay)}`, 'error');
    const schedule = meta.weekdays.filter((day) => draftSchedule[day]?.teacherId && draftSchedule[day]?.slot)
      .map((day) => {
        const { teacherId, slot, extra, lessonMode, endDate } = draftSchedule[day];
        return { day, teacherId, slot, ...(extra ? { extra, lessonMode, endDate } : {}) };
      });
    if (!schedule.length) return toast('En az bir ders günü ve saati seçin.', 'error');
    const button = el('appsSaveAssignment');
    button.disabled = true; button.textContent = 'Plan kontrol ediliyor...';
    el('appsAssignmentFeedback').classList.add('is-saving');
    try {
      const result = await api('POST', {
        action: 'placement-save', applicationId: item.id, applicationCreatedAt: item.createdAt,
        startDate: el('appsStartDate').value,
        programRevision: meta.programRevision || 0, expectedUpdatedAt: placementOf(item.id)?.updatedAt || '',
        schedule
      });
      const index = placements.findIndex((placement) => placement.applicationId === item.id);
      if (index >= 0) placements[index] = result.data; else placements.push(result.data);
      el('appsAssignmentState').textContent = 'Plan kaydedildi';
      el('appsAssignmentState').className = 'assignment-state is-ready';
      el('appsRemoveAssignment').hidden = false;
      renderStats(); renderTable(); renderTeacherGrid(); renderProgramFilters(); renderProgram(); renderScheduleRows(item);
      toast(`${schedule.length} günlük ders planı güvenle kaydedildi.`);
    } catch (error) {
      toast(error.message, 'error');
      el('appsAssignmentFeedback').className = 'assignment-feedback is-error';
      el('appsAssignmentFeedback').innerHTML = `<strong>Plan kaydedilemedi</strong><span>${escapeHtml(error.message)}</span>`;
    } finally {
      button.disabled = false; button.textContent = 'Ders planını kaydet';
    }
  }

  async function saveOnlineTeacherAssignment(item) {
    const teacherId = el('appsOnlineTeacher').value;
    if (!teacherId) return toast('Öğrenciye atanacak öğretmeni seçin.', 'error');
    const button = el('appsSaveAssignment');
    button.disabled = true; button.textContent = 'Atama kaydediliyor...';
    el('appsAssignmentFeedback').className = 'assignment-feedback is-saving';
    el('appsAssignmentFeedback').innerHTML = '<strong>Öğretmen ataması kontrol ediliyor...</strong>';
    try {
      const result = await api('POST', { action: 'online-teacher-assign', applicationId: item.id, applicationCreatedAt: item.createdAt, teacherId });
      const index = placements.findIndex((placement) => placement.applicationId === item.id);
      if (index >= 0) placements[index] = result.data; else placements.push(result.data);
      el('appsAssignmentState').textContent = 'Öğretmen atandı';
      el('appsAssignmentState').className = 'assignment-state is-ready';
      el('appsRemoveAssignment').hidden = false;
      el('appsAssignmentFeedback').className = 'assignment-feedback is-ready';
      el('appsAssignmentFeedback').innerHTML = `<strong>${escapeHtml(result.data.teacherName)} öğrenciye atandı.</strong><span>Online ders günü ve saati öğretmen ile veli tarafından ayrıca planlanabilir.</span>`;
      renderStats(); renderTable(); renderTeacherGrid(); renderTeacherFilter();
      toast(`${item.studentName} için ${result.data.teacherName} atandı.`);
    } catch (error) {
      el('appsAssignmentFeedback').className = 'assignment-feedback is-error';
      el('appsAssignmentFeedback').innerHTML = `<strong>Atama kaydedilemedi</strong><span>${escapeHtml(error.message)}</span>`;
      toast(error.message, 'error');
    } finally { button.disabled = false; button.textContent = 'Öğretmen atamasını kaydet'; }
  }

  async function removeAssignment() {
    const item = applications.find((record) => record.id === selectedId);
    if (!item) return;
    const isOnline = item.applicationType === 'online';
    const accepted = await confirmModal(
      isOnline ? 'Bu öğrencinin öğretmen ataması kaldırılacak. Başvuru kaydı korunur.' : 'Bu öğrencinin ders planı kaldırılacak. Başvuru kaydı korunur.',
      isOnline ? 'Öğretmen atamasını kaldır' : 'Ders planını kaldır', isOnline ? 'Atamayı kaldır' : 'Programı kaldır'
    );
    if (!accepted) return;
    try {
      await api('POST', { action: 'placement-remove', applicationId: item.id });
      placements = placements.filter((placement) => placement.applicationId !== item.id);
      el('appsStartDate').value = '';
      el('appsAssignmentState').textContent = isOnline ? 'Atama yapılmadı' : 'Planlanmadı';
      el('appsAssignmentState').className = 'assignment-state';
      el('appsRemoveAssignment').hidden = true;
      draftSchedule = Object.fromEntries(meta.weekdays.map((day) => [day, { teacherId: '', slot: '' }]));
      renderStats(); renderTable(); renderTeacherGrid(); renderProgramFilters(); renderProgram();
      if (isOnline) {
        el('appsOnlineTeacher').value = '';
        el('appsAssignmentFeedback').className = 'assignment-feedback';
        el('appsAssignmentFeedback').innerHTML = '<span>Öğrenciye atanacak öğretmeni seçin.</span>';
      } else renderScheduleRows(item);
      toast(isOnline ? 'Öğretmen ataması kaldırıldı.' : 'Ders planı kaldırıldı.');
    } catch (error) { toast(error.message, 'error'); }
  }

  async function saveReview() {
    const item = applications.find((record) => record.id === selectedId);
    if (!item) return;
    const button = el('appsSaveReview');
    button.disabled = true; button.textContent = 'Kaydediliyor...';
    el('appsModalNotice').textContent = '';
    try {
      const result = await api('POST', {
        action: 'update', id: item.id, createdAt: item.createdAt, status: el('appsReviewStatus').value,
        adminNote: el('appsAdminNote').value
      });
      Object.assign(item, result.data);
      renderStats(); renderTable();
      el('appsModalNotice').textContent = 'Değişiklikler kaydedildi.';
      el('appsModalNotice').className = 'apps-modal-notice is-success';
      toast(item.status === 'kayit-tamamlandi' ? 'Kayıt tamamlandı. Veli mesajı WhatsApp üzerinden açılabilir.' : 'Başvuru durumu güncellendi.');
    } catch (error) {
      el('appsModalNotice').textContent = error.message;
      el('appsModalNotice').className = 'apps-modal-notice is-error';
    } finally {
      button.disabled = false; button.textContent = 'Değerlendirmeyi kaydet';
    }
  }

  function messageFor(item, placement) {
    if (item.status === 'uygun-degil') return unsuitableApplicationMessage(item);
    const schedule = activeSchedule(placement);
    if (item.applicationType === 'online') {
      const teacherAssignments = placement.teacherId ? [{ teacherId: placement.teacherId, teacherName: placement.teacherName }] : schedule;
      const assignedTeachers = [...new Map(teacherAssignments.map((entry) => {
        const teacher = teacherOf(entry.teacherId);
        return [entry.teacherId || entry.teacherName, {
          name: entry.teacherName || teacher?.name || 'Öğretmen bilgisi eksik',
          phone: teacher?.phone || ''
        }];
      })).values()];
      const teacherText = assignedTeachers.map((teacher) => `*${teacher.name} ${formatTeacherPhone(teacher.phone)}*`).join('\n');
      const teacherCount = assignedTeachers.length;
      const teacherLabel = teacherCount > 1 ? 'Gönüllü Online Kuran-ı Kerim ve Güzel Ahlak Eğitmen bilgileri' : 'Gönüllü Online Kuran-ı Kerim ve Güzel Ahlak Eğitmen bilgisi';
      return `Merhaba Efendim,\n\nÖğrenciniz *${item.studentName}* için atanan ${teacherLabel} aşağıdaki gibidir. Müsait zamanınızda kendisi ile telefonla iletişim kurarak tanışma dersini planlayabilirsiniz.\n\n${teacherText || 'Öğretmen bilgisi belirtilmedi.'}\n\nİlginiz için teşekkür eder, Hayırlı Günler dileriz.\n\n*BİRLİKTE İYİLİK AKADEMİ*\nwww.birlikteiyilik.com`;
    }
    const groups = [];
    schedule.forEach((entry) => {
      const key = `${entry.teacherId}|${entry.slot}|${entry.lessonMode || item.applicationType}`;
      let group = groups.find((row) => row.key === key);
      if (!group) {
        group = { key, teacher: entry.teacherName || teacherOf(entry.teacherId)?.name || 'Belirtilmedi', slot: entry.slot, lessonMode: entry.lessonMode, days: [] };
        groups.push(group);
      }
      group.days.push(labels.days[entry.day] || entry.day);
    });
    const place = item.applicationType === 'online' ? 'online olarak' : "BİRLİKTE İYİLİK AKADEMİ'de";
    let programText = '';
    const hasExtra = schedule.some((entry) => entry.extra);
    if (hasExtra) {
      programText = `aşağıdaki gibidir.\n\n${groups.map((group) => {
        const time = group.slot === FLEXIBLE_SLOT ? 'Saati öğretmenle belirlenir' : group.slot;
        return `• *${group.days.join(', ')} · ${labels.type[group.lessonMode || item.applicationType]}* — ${time} · ${group.teacher}`;
      }).join('\n')}`;
    } else if (groups.length === 1) {
      const group = groups[0];
      programText = `*${group.days.join(', ')} günleri ${group.slot.replace(':', '.').replace('-', ' - ').replace(':', '.')} saatleri* arasında ${place} gerçekleşecektir.\n\nHoca Adı: *${group.teacher.toLocaleUpperCase('tr-TR')}*`;
    } else {
      programText = `haftalık olarak ${place} gerçekleşecektir.\n\n*Ders programı:*\n${groups.map((group) => `• *${group.days.join(', ')}: ${group.slot.replace(':', '.').replace('-', ' - ').replace(':', '.')}* — Hoca Adı: *${group.teacher.toLocaleUpperCase('tr-TR')}*`).join('\n')}`;
    }
    const start = new Date(`${placement.startDate}T00:00:00`);
    const startText = Number.isFinite(start.getTime())
      ? new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' }).format(start).toLocaleUpperCase('tr-TR')
      : placement.startDate;
    return `🌸 *BİRLİKTE İYİLİK AKADEMİ BİLGİLENDİRME* 🌸\n\nDeğerli Velimiz,\n\n*${item.studentName}*'ın Kur'an-ı Kerim ve Güzel Ahlak Kursu'ndaki programı ${programText}\n\nKursumuza *${startText}* günü itibariyle başlayabilir.\n\n${hasExtra ? 'Ders saatleri ve katılım ayrıntıları için öğretmeninizle iletişimde kalmanızı rica ederiz.' : 'Eğitimlerimizin verimli geçebilmesi için öğrencimizin ders saatlerine riayet etmesi, ders saatinden 5 dakika önce sınıfında bulunması konusunda sizlerin de hassasiyet göstermenizi rica ederiz.'}\n\nTeşekkür eder, hayırlı günler dileriz. 😊\n\n*BİRLİKTE İYİLİK AKADEMİ*`;
  }

  function nameWithCase(name, grammaticalCase) {
    const cleanName = String(name || '').trim().replace(/[’']+$/u, '');
    const chars = Array.from(cleanName.toLocaleLowerCase('tr-TR'));
    const last = chars[chars.length - 1] || '';
    const lastVowel = [...chars].reverse().find((char) => 'aeıioöuü'.includes(char)) || 'i';
    const suffix = grammaticalCase === 'genitive'
      ? ({ a: 'ın', ı: 'ın', o: 'un', u: 'un', e: 'in', i: 'in', ö: 'ün', ü: 'ün' }[lastVowel] || 'in')
      : 'aıou'.includes(lastVowel) ? 'a' : 'e';
    const buffer = grammaticalCase === 'genitive'
      ? ('aeıioöuü'.includes(last) ? 'n' : '')
      : ('aeıioöuü'.includes(last) ? 'y' : '');
    return `${cleanName}’${buffer}${suffix}`;
  }

  function unsuitableApplicationMessage(item) {
    const name = String(item.studentName || 'öğrencimiz').trim();
    const preferredName = name.split(/\s+/u).slice(0, 2).join(' ');
    return `Kıymetli Velimiz,\n\n${nameWithCase(name, 'genitive')} 2026–2027 eğitim dönemi başvurusuyla ilgili değerlendirme sürecimiz tamamlanmıştır.\n\nÖğrencimizin geçtiğimiz eğitim yılı ve yaz dönemi sürecine ait takip ve değerlendirme raporları birlikte incelenmiş; yapılan genel değerlendirme neticesinde maalesef bu dönem için kayıt oluşturulamamıştır.\n\nBu kararın öğrencimizin şahsına yönelik olmadığını, önceki dönemlerdeki eğitim süreci, devam durumu, uyum ve genel değerlendirmeler dikkate alınarak alındığını özellikle belirtmek isteriz.\n\nAnlayışınız için teşekkür eder, ${nameWithCase(preferredName, 'dative')} eğitim hayatında başarılar dileriz.\n\nBİRLİKTE İYİLİK AKADEMİ`;
  }

  function formatTeacherPhone(value) {
    let digits = String(value || '').replace(/\D/g, '').replace(/^90/, '');
    if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    if (digits.length === 10) return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    return value || 'Telefon belirtilmedi';
  }

  function openGuardianMessage(id) {
    const item = applications.find((record) => record.id === id);
    const placement = placementOf(id);
    if (!item) return;
    if (item.status !== 'uygun-degil' && !hasCurrentPlan(placement)) return toast('Önce ders planını tamamlayın.', 'error');
    const message = messageFor(item, placement);
    const rawPhone = item.guardianPhone || item.motherPhone || item.secondGuardianPhone || item.fatherPhone || '';
    let phone = String(rawPhone).replace(/\D/g, '');
    if (phone.length === 10) phone = `90${phone}`;
    else if (phone.length === 11 && phone.startsWith('0')) phone = `90${phone.slice(1)}`;
    if (!/^90\d{10}$/.test(phone)) return toast('Geçerli veli telefonu bulunamadı.', 'error');
    const query = new URLSearchParams({ phone, text: message, type: 'phone_number', app_absent: '0' });
    window.open(`https://api.whatsapp.com/send/?${query.toString()}`, '_blank', 'noopener,noreferrer');
    toast('WhatsApp açılıyor. Mesajı kontrol edip Gönder’e basın.');
  }

  async function setGuardianMessageSent(id, sent, input) {
    const item = applications.find((record) => record.id === id);
    if (!item) return;
    input.disabled = true;
    try {
      const result = await api('POST', { action: 'guardian-message-status', id, createdAt: item.createdAt, sent });
      Object.assign(item, result.data || { guardianMessageSent: sent });
      toast(sent ? 'Veli mesajı gönderildi olarak işaretlendi.' : 'Veli mesajı işareti kaldırıldı.');
    } catch (error) {
      input.checked = !sent;
      toast(error.message || 'Mesaj durumu kaydedilemedi.', 'error');
    } finally { input.disabled = false; }
  }

  function printTeacherProgram(teacherId) {
    const teacher = programTeachers(programEntries()).find((item) => item.id === teacherId);
    if (!teacher) return toast('Öğretmen programı bulunamadı.', 'error');
    const entries = programEntries().filter((entry) => entry.teacherId === teacherId)
      .sort((a, b) => meta.weekdays.indexOf(a.day) - meta.weekdays.indexOf(b.day) || rangeMinutes(a.slot).start - rangeMinutes(b.slot).start);
    if (!entries.length) return toast('Yazdırılacak atanmış ders bulunmuyor.', 'error');
    const rowsByStudentAndTime = new Map();
    entries.forEach((entry) => {
      const key = `${entry.applicationId}:${entry.slot}:${entry.lessonMode || ''}`;
      if (!rowsByStudentAndTime.has(key)) {
        rowsByStudentAndTime.set(key, { name: entry.studentName + (entry.extra ? ` · ${labels.type[entry.lessonMode]}` : ''), slot: entry.slot, days: [] });
      }
      const row = rowsByStudentAndTime.get(key);
      if (!row.days.includes(entry.day)) row.days.push(entry.day);
    });
    const rows = [...rowsByStudentAndTime.values()].sort((a, b) => rangeMinutes(a.slot).start - rangeMinutes(b.slot).start || a.name.localeCompare(b.name, 'tr'));
    const studentCount = new Set(entries.map((entry) => entry.applicationId)).size;
    const root = el('teacherPrintRoot');
    root.innerHTML = `<div class="teacher-print-page"><article class="teacher-print-sheet">
      <header class="teacher-print-head"><img src="/images/logo.png" alt="Birlikte İyilik Akademi"><div><span>HAFTALIK DERS NOTLARI</span><h1>${escapeHtml(teacher.name)}</h1><p>${escapeHtml(labels.type[activeApplicationType] || activeApplicationType)} · Saat sıralı öğrenci listesi</p></div><div class="print-note-meta"><strong>${studentCount} öğrenci</strong><span>Hafta: ____ / ____ - ____ / ____</span></div></header>
      <table class="teacher-note-table"><colgroup><col class="print-number-col"><col class="print-time-col"><col class="print-student-col"><col class="print-days-col"><col class="print-note-col"></colgroup>
        <thead><tr><th>No</th><th>Saat</th><th>Öğrenci</th><th>Ders günleri</th><th>Ders notları / ödev / takip</th></tr></thead>
        <tbody>${rows.map((row, index) => `<tr><td class="print-row-number">${index + 1}</td><td class="print-note-time">${escapeHtml(row.slot.replace(/:/g, '.').replace('-', ' - '))}</td><td class="print-student-name"><strong>${escapeHtml(row.name)}</strong></td><td class="print-note-days">${row.days.map((day) => `<span>${escapeHtml(labels.days[day])}</span>`).join(', ')}</td><td class="print-note-cell"><div class="print-note-space" aria-label="${escapeHtml(row.name)} için not alanı"></div></td></tr>`).join('')}</tbody>
      </table>
    </article></div>`;
    document.body.classList.add('printing-teacher-program');
    window.setTimeout(() => { fitTeacherNotePage(); window.print(); }, 40);
  }

  function fitTeacherNotePage() {
    const root = el('teacherPrintRoot');
    const page = root.querySelector('.teacher-print-page');
    const sheet = root.querySelector('.teacher-print-sheet');
    if (!page || !sheet) return;
    root.classList.add('is-measuring');
    try {
      sheet.style.transform = 'none';
      sheet.style.width = '210mm';
      const scale = Math.min(1, (page.clientHeight - 2) / sheet.scrollHeight);
      sheet.style.width = `${210 / scale}mm`;
      sheet.style.transform = `scale(${scale})`;
    } finally { root.classList.remove('is-measuring'); }
  }

  function teacherMessageFor(item, placement) {
    const assignedTeacherNames = [...new Set((placement?.teacherId ? [{ teacherId: placement.teacherId, teacherName: placement.teacherName }] : placement?.schedule || [])
      .map((entry) => entry.teacherName || teacherOf(entry.teacherId)?.name)
      .filter(Boolean))];
    const teacherFirstName = assignedTeacherNames.length === 1
      ? assignedTeacherNames[0].trim().split(/\s+/)[0]
      : '';
    const greeting = teacherFirstName ? `${teacherFirstName} Hocam Merhabalar,` : 'Hocam Merhabalar,';
    const levelText = {
      'hic-bilmiyor': 'Kur’an-ı Kerim okumayı bilmiyor',
      'elif-ba': 'Elif-Ba okuyor',
      okuyabiliyor: 'Kur’an-ı Kerim okuyor',
      'gelistirmek-istiyor': 'Kur’an-ı Kerim okuyor fakat ilerletmek istiyor',
      tecvid: 'Tecvid öğrenmek istiyor'
    }[item.quranLevel] || labels.level[item.quranLevel] || item.quranLevel || 'Belirtilmedi';
    const guardianName = item.guardianName || item.motherName || 'Belirtilmedi';
    const guardianPhone = formatPhone(item.guardianPhone || item.motherPhone) || 'Belirtilmedi';
    const secondGuardian = item.secondGuardianName ? `\nİkinci Veli Bilgisi: ${item.secondGuardianName} ${formatPhone(item.secondGuardianPhone)}` : '';
    const location = item.location || item.address || 'Belirtilmedi';

    return `${greeting}\n\nAşağıdaki bilgileri bulunan öğrencimiz Online Kur’an-ı Kerim ve Güzel Ahlak eğitimi almak istemektedir. Telefon numaranız, onayınızın ardından öğrencimizin velisiyle paylaşılacaktır. Onayınızı rica ederiz.\n\nÖğrenci: ${item.studentName || 'Belirtilmedi'}\nDoğum Tarihi: ${formatNumericDate(item.birthDate)}\nSeviyesi: ${levelText}\nSınıfı: ${item.grade ? `${item.grade}. Sınıf` : 'Belirtilmedi'}\nVeli Bilgisi: ${guardianName} ${guardianPhone}${secondGuardian}\nİkamet: ${location}\n\nTeşekkür eder, hayırlı günler dileriz.\nBİRLİKTE İYİLİK AKADEMİ\nwww.birlikteiyilik.com\n0534 811 77 57`;
  }

  async function copyTeacherMessage(id) {
    const item = applications.find((record) => record.id === id);
    if (!item || item.applicationType !== 'online') return toast('Online başvuru bulunamadı.', 'error');
    const message = teacherMessageFor(item, placementOf(id));
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(message);
      else {
        const area = document.createElement('textarea');
        area.value = message; area.style.position = 'fixed'; area.style.opacity = '0';
        document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove();
      }
      toast(`${item.studentName} için hocaya gönderilecek mesaj kopyalandı.`);
    } catch (_) { toast('Hocaya gönderilecek mesaj kopyalanamadı.', 'error'); }
  }

  function exportRows() {
    return filterData().map((item) => {
      const placement = placementOf(item.id);
      const row = {
        'Başvuru No': item.reference, 'Başvuru Tarihi': formatDate(item.createdAt, true),
        'Başvuru Türü': labels.type[item.applicationType] || item.applicationType,
        'Durum': labels.status[item.status] || item.status, 'Öğrenci Adı Soyadı': item.studentName,
        'T.C. Kimlik No': String(item.tckn || ''), 'Doğum Tarihi': item.birthDate,
        'Cinsiyet': labels.gender[item.gender] || item.gender, 'Okul': item.school, 'Sınıf': item.grade,
        'Kur’an Seviyesi': labels.level[item.quranLevel] || item.quranLevel,
        'Müsait Saatler': (item.availabilityRanges || item.availabilitySlots || []).join(', '), 'Veli Adı Soyadı': item.guardianName,
        'Yakınlık': labels.relation[item.guardianRelation] || item.guardianRelation,
        'Veli Telefonu': formatPhone(item.guardianPhone), 'Öğrenci Telefonu': formatPhone(item.studentPhone),
        'İkinci Veli': item.secondGuardianName, 'İkinci Veli Telefonu': formatPhone(item.secondGuardianPhone),
        'Anne Adı': item.motherName || '', 'Anne Telefonu': formatPhone(item.motherPhone),
        'Baba Adı': item.fatherName || '', 'Baba Telefonu': formatPhone(item.fatherPhone),
        'Adres': item.address, 'İl': item.province || '', 'İlçe': item.district || '', 'İlçe / Şehir': item.location || '', 'Daha Önce Eğitim': labels.previous[item.previousTraining] || item.previousTraining,
        'Önceki Program': item.previousTrainingDetail, 'Veli Notu': item.notes,
        'Bizi Nereden Duydu': labels.referral[item.referralSource] || item.referralSource || '', 'Diğer Kaynak': item.referralOther || '',
        'Görsel Paylaşım İzni': labels.media[item.consents?.mediaConsent] || item.consents?.mediaConsent,
        'Atanan Öğretmen': placement?.teacherName || teacherOf(placement?.teacherId)?.name || [...new Set((placement?.schedule || []).map((entry) => entry.teacherName || teacherOf(entry.teacherId)?.name).filter(Boolean))].join(', '),
        'Başlangıç Günü': placement?.startDate || '', 'Yönetici Notu': item.adminNote
      };
      meta.weekdays.forEach((day) => {
        const entry = placement?.schedule?.find((scheduled) => scheduled.day === day);
        row[`${labels.days[day]} Öğretmen`] = entry?.teacherName || teacherOf(entry?.teacherId)?.name || '';
        row[`${labels.days[day]} Saat`] = entry?.slot || '';
        row[`${labels.days[day]} Ders şekli`] = entry ? labels.type[entry.lessonMode || item.applicationType] : '';
      });
      return row;
    });
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
    URL.revokeObjectURL(url);
  }
  function workspaceExport() {
    if (activeWorkspaceView === 'teachers') return { rows: filteredTeacherRows(), label: 'ogretmenler', title: 'Öğretmenler' };
    if (activeWorkspaceView === 'schedule') return { rows: filteredProgramEntries(), label: 'ders-programi', title: 'Ders Programı' };
    if (activeWorkspaceView === 'reports') return { rows: reportExportRows(), label: 'yoklama-raporu', title: 'Yoklama Raporu' };
    return { rows: exportRows(), label: 'basvurular', title: activeApplicationType === 'online' ? 'Online Başvurular' : 'Yüz Yüze Başvurular' };
  }

  function exportCsv() {
    const { rows, label } = workspaceExport();
    if (!rows.length) return toast('Seçili bölümde filtrelerle eşleşen kayıt bulunamadı.', 'error');
    const headers = Object.keys(rows[0]);
    const safe = (value) => {
      let text = String(value == null ? '' : value);
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const csv = [headers.map(safe).join(';'), ...rows.map((row) => headers.map((key) => safe(row[key])).join(';'))].join('\r\n');
    download(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }), `bia-${activeApplicationType}-${label}-${dateValue(new Date())}.csv`);
    toast(`Filtrelenmiş ${label.replace(/-/g, ' ')} CSV olarak indirildi.`);
  }
  function exportExcel() {
    if (activeWorkspaceView === 'schedule') return exportProgramExcel();
    const { rows, label, title } = workspaceExport();
    if (!rows.length) return toast('Seçili bölümde filtrelerle eşleşen kayıt bulunamadı.', 'error');
    if (!window.XLSX) return toast('Excel bileşeni yüklenemedi; CSV kullanabilirsiniz.', 'error');
    const sheet = XLSX.utils.json_to_sheet(rows);
    sheet['!cols'] = Object.keys(rows[0]).map((key) => ({ wch: Math.min(42, Math.max(13, key.length + 2)) }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, title.slice(0, 31));
    XLSX.writeFile(workbook, `bia-${activeApplicationType}-${label}-${dateValue(new Date())}.xlsx`, { compression: true });
    toast(`Filtrelenmiş ${label.replace(/-/g, ' ')} Excel olarak indirildi.`);
  }

  let programExcelLoading;
  function loadProgramExcel() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    if (!programExcelLoading) programExcelLoading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/js/vendor/exceljs-4.4.0.min.js';
      script.onload = () => window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error('Excel bileşeni yüklenemedi.'));
      script.onerror = () => { script.remove(); reject(new Error('Excel bileşeni yüklenemedi; tekrar deneyin.')); };
      document.head.appendChild(script);
    }).catch((error) => { programExcelLoading = null; throw error; });
    return programExcelLoading;
  }

  async function exportProgramExcel() {
    const view = programViewData();
    if (!view.teachers.length) return toast('Filtrelerle eşleşen öğretmen bulunamadı.', 'error');
    const button = el('appsExcel');
    if (button.disabled) return;
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Excel hazırlanıyor…';
    try {
      const filterLabel = ['programGender', 'programDay', 'programTeacher', 'programSlot']
        .map((id) => el(id).selectedOptions[0].textContent).join(' · ') +
        (el('programSearch').value.trim() ? ` · Arama: ${el('programSearch').value.trim()}` : '');
      const model = { ...view, days: view.days.map((day) => ({ id: day, label: labels.days[day] || day })) };
      const ExcelJS = await loadProgramExcel();
      const workbook = window.BIAProgramExcel.buildWorkbook(ExcelJS, model, { date: dateValue(new Date()), filterLabel });
      const buffer = await workbook.xlsx.writeBuffer();
      download(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        `bia-${activeApplicationType}-ders-programi-${dateValue(new Date())}.xlsx`);
      toast('Genel program ve öğretmen tabloları renkli Excel olarak indirildi.');
    } catch (error) {
      toast(error.message || 'Excel hazırlanamadı. Tekrar deneyin.', 'error');
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  }

  function reportExportRows() {
    return reportRows(true).map((row) => ({
      'Ders Tarihi': row.lessonDate,
      'Gün': labels.days[row.day] || row.day,
      'Saat': row.slot,
      'Öğretmen': row.teacherName,
      'Öğrenci': row.studentName,
      'Başvuru No': row.applicationReference,
      'Eğitim Türü': labels.type[row.lessonMode || row.applicationType] || row.applicationType,
      'Yoklama Durumu': labels.attendance[row.status] || row.status,
      'Not': row.note || '',
      'Son Güncelleme': row.updatedAt ? formatDate(row.updatedAt, true) : ''
    }));
  }

  function exportReportCsv() {
    const rows = reportExportRows();
    if (!rows.length) return toast('Dışa aktarılacak yoklama kaydı bulunamadı.', 'error');
    const headers = Object.keys(rows[0]);
    const safe = (value) => {
      let text = String(value == null ? '' : value);
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const csv = [headers.map(safe).join(';'), ...rows.map((row) => headers.map((key) => safe(row[key])).join(';'))].join('\r\n');
    download(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }), `bia-${activeApplicationType}-yoklama-${dateValue(new Date())}.csv`);
    toast('Yoklama raporu CSV olarak indirildi.');
  }

  function exportReportExcel() {
    const rows = reportExportRows();
    if (!rows.length) return toast('Dışa aktarılacak yoklama kaydı bulunamadı.', 'error');
    if (!window.XLSX) return toast('Excel bileşeni yüklenemedi; CSV kullanabilirsiniz.', 'error');
    const sheet = XLSX.utils.json_to_sheet(rows);
    sheet['!cols'] = Object.keys(rows[0]).map((key) => ({ wch: Math.min(36, Math.max(13, key.length + 2)) }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, activeApplicationType === 'online' ? 'Online Yoklama' : 'Yüz Yüze Yoklama');
    XLSX.writeFile(workbook, `bia-${activeApplicationType}-yoklama-${dateValue(new Date())}.xlsx`, { compression: true });
    toast('Yoklama raporu Excel olarak indirildi.');
  }

  function resetReportFilters() {
    const range = thisWeekRange();
    el('reportsFrom').value = range.from;
    el('reportsTo').value = range.to;
    el('reportsTeacher').value = '';
    el('reportsStatus').value = '';
    el('reportsSearch').value = '';
    renderReports();
  }

  function resetFilters() {
    ['appsSearch', 'appsGender', 'appsGrade', 'appsLevel', 'appsPreviousTraining', 'appsStatus', 'appsPlanState', 'appsTeacher', 'appsFrom', 'appsTo']
      .forEach((id) => { el(id).value = ''; });
    renderTable();
  }

  async function seedDemoData() {
    const refreshing = el('programDemoSeed').dataset.mode === 'refresh';
    const accepted = await confirmModal(
      refreshing
        ? 'Test öğrencilerinin müsait saat tercihleri güncellenecek. Gerçek kayıtlar etkilenmez.'
        : 'Gerçek kayıtlardan “Test” etiketiyle ayrılan 5 kız, 5 erkek öğrenci ve 5 öğretmen oluşturulacak.',
      refreshing ? 'Test verisini güncelle' : 'Test verisini kur', refreshing ? 'Tercihleri güncelle' : '10 öğrenci + 5 öğretmen ekle'
    );
    if (!accepted) return;
    const button = el('programDemoSeed');
    button.disabled = true; button.textContent = 'Test verisi hazırlanıyor...';
    try {
      await api('POST', { action: 'demo-seed' });
      loaded = false;
      await load(false);
      switchView('applications');
      toast('10 test öğrencisi ve 5 test öğretmeni hazır.');
    } catch (error) {
      button.disabled = false; button.textContent = refreshing ? 'Test verisini güncelle' : 'Test verisini kur'; toast(error.message, 'error');
    }
  }

  async function removeDemoData() {
    const demoApplications = applications.filter((item) => item.isDemo).length;
    const demoTeachers = teachers.filter((item) => item.isDemo).length;
    const accepted = await confirmModal(
      `${demoApplications} test öğrencisi, ${demoTeachers} test öğretmeni ve bunlara bağlı ders atamaları silinecek. Gerçek kayıtlar korunacak.`,
      'Test verilerini sil', 'Test verilerini sil'
    );
    if (!accepted) return;
    const button = el('programDemoSeed');
    button.disabled = true; button.textContent = 'Test verileri siliniyor...';
    try {
      const result = await api('POST', { action: 'bulk-delete', scope: 'demo' });
      loaded = false;
      await load(false);
      toast(`${result.data.removedApplications || 0} test öğrencisi ve ${result.data.removedTeachers || 0} test öğretmeni silindi.`);
    } catch (error) {
      button.disabled = false; button.textContent = 'Test verilerini sil'; toast(error.message, 'error');
    }
  }

  async function deleteApplication() {
    const item = applications.find((record) => record.id === selectedId);
    if (!item) return;
    const hasAssignment = Boolean(placementOf(item.id));
    const accepted = await confirmModal(
      `${item.studentName} adlı öğrencinin başvurusu${hasAssignment ? ' ve ders ataması' : ''} silinecek.`,
      'Öğrenciyi sil', 'Öğrenciyi sil'
    );
    if (!accepted) return;
    const button = el('appsDeleteApplication');
    button.disabled = true; button.textContent = 'Siliniyor...';
    try {
      await api('POST', {
        action: 'application-delete', applicationId: item.id, applicationCreatedAt: item.createdAt
      });
      applications = applications.filter((record) => record.id !== item.id);
      placements = placements.filter((placement) => placement.applicationId !== item.id);
      closeDetail();
      renderStats(); renderTeacherFilter(); renderProgramFilters(); renderTable(); renderTeacherGrid(); renderProgram();
      toast(`${item.studentName} panelden silindi.`);
    } catch (error) {
      button.disabled = false; button.textContent = 'Öğrenciyi sil'; toast(error.message, 'error');
    }
  }

  async function deleteTeacher() {
    const teacher = teacherOf(el('teacherId').value);
    if (!teacher) return;
    const assigned = placements.filter((placement) => placement.teacherId === teacher.id ||
      placement.schedule?.some((entry) => entry.teacherId === teacher.id)).length;
    const accepted = await confirmModal(
      `${teacher.name} silinecek.${assigned ? ` Öğretmene bağlı ${assigned} öğrenci programı da kaldırılacak; öğrenci başvuruları korunacak.` : ''}`,
      'Öğretmeni sil', 'Öğretmeni sil'
    );
    if (!accepted) return;
    const button = el('teacherDelete');
    button.disabled = true; button.textContent = 'Siliniyor...';
    try {
      await api('POST', { action: 'teacher-delete', teacherId: teacher.id, removeAssignments: true });
      teachers = teachers.filter((item) => item.id !== teacher.id);
      placements = placements.filter((placement) =>
        placement.teacherId !== teacher.id && !placement.schedule?.some((entry) => entry.teacherId === teacher.id));
      closeTeacherDialog();
      renderStats(); renderTeacherFilter(); renderProgramFilters(); renderTable(); renderTeacherGrid(); renderProgram();
      toast(`${teacher.name} ve ${assigned} bağlı program silindi.`);
    } catch (error) {
      button.disabled = false; button.textContent = 'Öğretmeni sil'; toast(error.message, 'error');
    }
  }

  function openDataManagement() {
    renderStats();
    el('dataManagementFeedback').textContent = '';
    const counts = {
      demo: applications.filter((item) => item.isDemo).length + teachers.filter((item) => item.isDemo).length + placements.filter((item) => item.isDemo).length,
      assignments: placements.length, teachers: teachers.length, applications: applications.length
    };
    document.querySelectorAll('[data-bulk-delete]').forEach((button) => { button.disabled = !counts[button.dataset.bulkDelete]; });
    const dialog = el('dataManagementDialog');
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  }

  function closeDataManagement() {
    const dialog = el('dataManagementDialog');
    if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open');
  }

  async function bulkDelete(scope, button) {
    const definitions = {
      demo: {
        title: 'Test verilerini sil', action: 'Test verilerini sil',
        message: 'Yalnız Test etiketli öğrenciler, öğretmenler ve bunlara bağlı atamalar silinecek. Gerçek kayıtlar korunacak.'
      },
      assignments: {
        title: 'Tüm atamaları sil', action: 'Tüm atamaları sil',
        message: `${placements.length} haftalık ders ataması silinecek. Öğrenci ve öğretmen kayıtları korunacak.`
      },
      teachers: {
        title: 'Tüm öğretmenleri sil', action: 'Öğretmenleri ve atamaları sil',
        message: `${teachers.length} öğretmen ve ${placements.length} haftalık ders ataması silinecek. Öğrenci başvuruları korunacak.`
      },
      applications: {
        title: 'Tüm öğrencileri sil', action: 'Öğrencileri ve atamaları sil',
        message: `${applications.length} öğrenci başvurusu ve bunlara bağlı ders atamaları silinecek. Öğretmen kayıtları korunacak.`
      }
    };
    const definition = definitions[scope];
    if (!definition) return;
    const accepted = await confirmModal(definition.message, definition.title, definition.action);
    if (!accepted) return;
    const originalText = button.textContent;
    button.disabled = true; button.textContent = 'Siliniyor...';
    try {
      const result = await api('POST', { action: 'bulk-delete', scope });
      loaded = false;
      closeDataManagement();
      await load(false);
      const removed = result.data || {};
      toast(`${(removed.removedApplications || 0) + (removed.removedTeachers || 0) + (removed.removedAssignments || 0)} kayıt silindi.`);
    } catch (error) {
      button.disabled = false; button.textContent = originalText;
      el('dataManagementFeedback').textContent = error.message;
      el('dataManagementFeedback').className = 'data-management-feedback is-error';
    }
  }

  function resetProgramFilters() {
    ['programSearch', 'programDay', 'programTeacher', 'programSlot', 'programGender'].forEach((id) => { el(id).value = ''; });
    renderProgramFilters();
    renderProgram();
  }

  function renderWorkspaceData() {
    renderStats();
    renderTeacherFilter();
    renderProgramFilters();
    renderTable();
    renderTeacherGrid();
    renderProgram();
    renderReportFilters();
    renderReports();
  }

  function updateWorkspaceShell() {
    const inWorkspace = Boolean(activeApplicationType);
    const isOnline = activeApplicationType === 'online';
    el('appsModeChooser').hidden = inWorkspace;
    el('appsWorkspace').hidden = !inWorkspace;
    el('appsCsv').hidden = !inWorkspace;
    el('appsExcel').hidden = !inWorkspace;
    el('applicationsScreen').classList.toggle('is-online-workspace', isOnline);
    if (!inWorkspace) {
      el('appsHeaderEyebrow').textContent = 'Öğrenci kabul merkezi';
      el('appsHeaderTitle').textContent = 'Eğitim çalışma alanını seçin';
      el('appsHeaderCopy').textContent = 'Online ve yüz yüze süreçleri birbirinden bağımsız yönetin.';
      return;
    }
    const modeName = isOnline ? 'Online eğitim' : 'Yüz yüze eğitim';
    el('appsHeaderEyebrow').textContent = isOnline ? 'Online öğrenci kabul merkezi' : 'Yüz yüze öğrenci kabul merkezi';
    el('appsHeaderTitle').textContent = `${modeName} yönetimi`;
    el('appsHeaderCopy').textContent = isOnline
      ? 'Online başvuruları inceleyin ve öğrencileri uygun öğretmenlere atayın.'
      : `${modeName} başvurularını, öğretmen atamalarını ve ders programını ayrı yönetin.`;
    el('appsWorkspaceTitle').textContent = modeName;
    el('appsTeacherViewCopy').textContent = `${modeName} için görev alan öğretmenlerin günlerini ve kapasitesini yönetin.`;
    el('appsProgramViewCopy').textContent = `${modeName} öğretmen yükünü ve birebir derslerini tek bakışta takip edin.`;
    el('programModeLabel').textContent = modeName;
    el('programModeDot').className = isOnline ? 'is-online' : 'is-face';
    el('programDemoSeed').hidden = isOnline;
    el('programDataTools').textContent = 'Tüm veri yönetimi';
    el('appsSaveAssignment').textContent = isOnline ? 'Öğretmen atamasını kaydet' : 'Ders planını kaydet';
    el('appsRemoveAssignment').textContent = isOnline ? 'Öğretmen atamasını kaldır' : 'Programı kaldır';
  }

  function selectApplicationType(type) {
    if (!['yuz-yuze', 'online'].includes(type)) return;
    activeApplicationType = type;
    resetFilters();
    resetProgramFilters();
    updateWorkspaceShell();
    switchView('applications');
    renderWorkspaceData();
    window.requestAnimationFrame(() => el('appsBackToModes').focus({ preventScroll: true }));
  }

  function showTypeChooser() {
    activeApplicationType = '';
    updateWorkspaceShell();
    renderStats();
    syncWorkspaceRoute();
  }

  function syncWorkspaceRoute() {
    syncPanelRoute({ section: 'applications', mode: activeApplicationType, view: activeWorkspaceView, reportView: activeReportView });
  }

  function switchView(view, updateRoute = true) {
    if (view === 'schedule' && activeApplicationType === 'online') view = 'applications';
    activeWorkspaceView = view;
    const views = { applications: 'appsApplicationsView', teachers: 'appsTeachersView', schedule: 'appsScheduleView', reports: 'appsReportsView' };
    const tabs = { applications: 'appsTabApplications', teachers: 'appsTabTeachers', schedule: 'appsTabSchedule', reports: 'appsTabReports' };
    Object.entries(views).forEach(([name, id]) => {
      const active = name === view;
      el(id).hidden = !active;
      el(id).classList.toggle('is-active', active);
      el(tabs[name]).classList.toggle('is-active', active);
      el(tabs[name]).setAttribute('aria-selected', String(active));
    });
    if (view === 'schedule') renderProgram();
    if (view === 'reports') renderReports();
    if (updateRoute) syncWorkspaceRoute();
  }

  function closeTeacherDialog() {
    const dialog = el('teacherDialog');
    if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open');
  }
  function openTeacherDialog(teacherId) {
    const teacher = teacherId ? teacherOf(teacherId) : null;
    el('teacherForm').reset();
    el('teacherId').value = teacher?.id || '';
    el('teacherName').value = teacher?.name || '';
    el('teacherPhone').value = teacher ? formatPhone(teacher.phone) : '';
    el('teacherUsername').value = teacher?.username || '';
    el('teacherPassword').value = '';
    el('teacherPassword').required = !teacher?.hasLogin;
    el('teacherPassword').type = 'password';
    el('teacherPasswordToggle').textContent = 'Göster';
    el('teacherLoginState').textContent = teacher?.hasLogin ? 'Giriş hazır' : teacher ? 'Giriş eksik' : 'Yeni hesap';
    el('teacherLoginState').className = teacher?.hasLogin ? 'is-ready' : '';
    el('teacherPasswordHint').textContent = teacher?.hasLogin ? 'Boş bırakırsanız mevcut şifre değişmez.' : 'En az 8 karakter; bu hesap için zorunludur.';
    document.querySelectorAll('[name="teacherGender"]').forEach((input) => { input.checked = input.value === teacher?.gender; });
    document.querySelectorAll('[name="teacherModes"]').forEach((input) => {
      input.checked = teacher ? teacher.modes?.includes(input.value) || false : input.value === activeApplicationType;
    });
    document.querySelectorAll('[name="teacherDays"]').forEach((input) => { input.checked = teacher?.days?.includes(input.value) || false; });
    el('teacherActive').checked = teacher ? teacher.active : true;
    el('teacherDelete').hidden = !teacher;
    el('teacherDelete').disabled = false;
    el('teacherDelete').textContent = 'Öğretmeni sil';
    el('teacherDialogTitle').textContent = teacher ? 'Öğretmeni düzenle' : 'Yeni öğretmen';
    el('teacherFormNotice').textContent = '';
    const dialog = el('teacherDialog');
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    window.setTimeout(() => el('teacherName').focus(), 80);
  }
  async function saveTeacher(event) {
    event.preventDefault();
    const gender = document.querySelector('[name="teacherGender"]:checked')?.value || '';
    const modes = [...document.querySelectorAll('[name="teacherModes"]:checked')].map((input) => input.value);
    const days = [...document.querySelectorAll('[name="teacherDays"]:checked')].map((input) => input.value);
    const currentTeacher = teacherOf(el('teacherId').value);
    const username = el('teacherUsername').value.trim().toLowerCase().replace(/ı/g, 'i').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    const password = el('teacherPassword').value;
    if (!el('teacherName').value.trim() || !el('teacherPhone').value.trim() || !username ||
      (!currentTeacher?.hasLogin && password.length < 8) || !gender || !modes.length || !days.length) {
      el('teacherFormNotice').textContent = 'Ad, telefon, geçerli kullanıcı adı, şifre, cinsiyet, eğitim türü ve çalışma günlerini tamamlayın.';
      el('teacherFormNotice').className = 'teacher-form-notice is-error';
      return;
    }
    const button = el('teacherSave');
    button.disabled = true; button.textContent = 'Kaydediliyor...';
    try {
      const result = await api('POST', {
        action: 'teacher-save', teacher: {
          id: el('teacherId').value, name: el('teacherName').value, phone: el('teacherPhone').value,
          username, password, gender, modes, days, active: el('teacherActive').checked
        }
      });
      const index = teachers.findIndex((teacher) => teacher.id === result.data.id);
      if (index >= 0) teachers[index] = result.data; else teachers.push(result.data);
      renderStats(); renderTeacherFilter(); renderProgramFilters(); renderTeacherGrid(); renderTable(); renderProgram();
      closeTeacherDialog(); toast(`${result.data.name} kaydedildi.`);
    } catch (error) {
      el('teacherFormNotice').textContent = error.message;
      el('teacherFormNotice').className = 'teacher-form-notice is-error';
    } finally { button.disabled = false; button.textContent = 'Öğretmeni kaydet'; }
  }

  window.showApplications = function () { return navigatePanel({ section: 'applications' }); };
  window.renderApplicationsRoute = function (route) {
    showScreen('applicationsScreen');
    const mode = route.mode || '';
    if (mode !== activeApplicationType) {
      activeApplicationType = mode;
      resetFilters(); resetProgramFilters(); resetReportFilters();
    }
    updateWorkspaceShell();
    switchReportView(route.reportView || 'overview', false);
    switchView(route.view || 'applications', false);
    renderWorkspaceData();
    return load(false);
  };

  document.addEventListener('DOMContentLoaded', () => {
    el('programEdit').innerHTML = programControlIcon();
    el('programEdit').addEventListener('click', () => openProgramHours('general'));
    el('programHoursForm').addEventListener('submit', (event) => { event.preventDefault(); saveProgramHours(); });
    el('programHoursClose').addEventListener('click', closeProgramHours);
    el('programHoursCancel').addEventListener('click', closeProgramHours);
    el('programHoursDialog').addEventListener('cancel', (event) => { if (programEditor?.saving) event.preventDefault(); });
    el('programHoursDialog').addEventListener('close', () => {
      if (el('programHoursDialog').open) return;
      programEditor = null;
      const trigger = programEditorTeacher ? document.querySelector(`[data-program-teacher-edit="${CSS.escape(programEditorTeacher)}"]`) : null;
      (trigger || el('programEdit')).focus({ preventScroll: true });
    });
    el('programHoursDialog').addEventListener('click', (event) => { if (event.target === el('programHoursDialog')) closeProgramHours(); });
    el('programHoursTeacherSearch').addEventListener('input', renderProgramTeacherChoices);
    el('programHoursTeacherList').addEventListener('change', (event) => {
      const input = event.target.closest('[data-program-hour-teacher]');
      if (!input || !programEditor) return;
      const id = input.dataset.programHourTeacher;
      if (input.checked) programEditor.teacherIds.add(id); else programEditor.teacherIds.delete(id);
      if (!programEditor.dirty && programEditor.teacherIds.size) {
        programEditor.rows = hourRows([...new Set([...programEditor.teacherIds].flatMap((teacherId) => teacherSlots(teacherId)))].sort());
      }
      renderProgramTeacherChoices(); renderProgramHourRows();
      el('programHoursTeacherList').querySelector(`[data-program-hour-teacher="${CSS.escape(id)}"]`)?.focus();
    });
    el('programHoursRows').addEventListener('input', (event) => {
      const input = event.target;
      if (!programEditor || !input.matches('[data-hour-start], [data-hour-end]')) return;
      const index = Number(input.dataset.hourStart ?? input.dataset.hourEnd);
      if (/^\d{4}$/.test(input.value) || /^\d{1,2}[:.]\d{2}$/.test(input.value)) input.value = normalizeProgramTime(input.value);
      programEditor.rows[index][input.matches('[data-hour-start]') ? 'start' : 'end'] = input.value;
      programEditor.dirty = true;
      updateProgramHoursFeedback();
    });
    el('programHoursRows').addEventListener('focusout', (event) => {
      const input = event.target;
      if (!programEditor || !input.matches('[data-hour-start], [data-hour-end]')) return;
      input.value = normalizeProgramTime(input.value);
      const index = Number(input.dataset.hourStart ?? input.dataset.hourEnd);
      programEditor.rows[index][input.matches('[data-hour-start]') ? 'start' : 'end'] = input.value;
      updateProgramHoursFeedback();
    });
    el('programHoursRows').addEventListener('click', (event) => {
      const button = event.target.closest('[data-hour-remove]');
      if (!programEditor || !button || button.disabled) return;
      programEditor.rows.splice(Number(button.dataset.hourRemove), 1); programEditor.dirty = true;
      renderProgramHourRows();
      el('programHoursAdd').focus();
    });
    el('programHoursAdd').addEventListener('click', () => {
      if (!programEditor || programEditor.rows.length >= 72) return;
      const start = programEditor.rows.map((row) => row.end).filter(Boolean).sort().at(-1) || '15:00';
      const [hour, minute] = start.split(':').map(Number);
      const endMinute = Math.min(1439, hour * 60 + minute + 20);
      const end = `${String(Math.floor(endMinute / 60)).padStart(2, '0')}:${String(endMinute % 60).padStart(2, '0')}`;
      programEditor.rows.push({ previousSlot: '', start, end }); programEditor.dirty = true;
      renderProgramHourRows();
      const input = el('programHoursRows').querySelector(`[data-hour-start="${programEditor.rows.length - 1}"]`);
      input.focus(); input.scrollIntoView({ block: 'nearest' });
    });
    el('programHoursReset').addEventListener('click', () => saveProgramHours(true));
    el('programBoard').addEventListener('click', (event) => {
      const button = event.target.closest('[data-program-teacher-edit]');
      if (button) openProgramHours('teachers', button.dataset.programTeacherEdit);
    });
    el('applicationsScreen').addEventListener('click', (event) => {
      const button = event.target.closest('[data-student-info-id]');
      if (button) { event.stopPropagation(); openStudentInfo(button.dataset.studentInfoId); }
    }, true);
    el('studentInfoClose').addEventListener('click', closeStudentInfo);
    el('studentInfoDone').addEventListener('click', closeStudentInfo);
    el('studentInfoReview').addEventListener('click', () => { const id = infoStudentId; closeStudentInfo(); openDetail(id); });
    el('studentInfoDialog').addEventListener('click', (event) => { if (event.target === el('studentInfoDialog')) closeStudentInfo(); });
    el('studentInfoDialog').addEventListener('close', () => { infoRequest += 1; });
    const filterIds = ['appsSearch', 'appsGender', 'appsGrade', 'appsLevel', 'appsPreviousTraining', 'appsStatus', 'appsPlanState', 'appsTeacher', 'appsFrom', 'appsTo'];
    filterIds.forEach((id) => el(id).addEventListener(id === 'appsSearch' ? 'input' : 'change', renderTable));
    el('appsReset').addEventListener('click', resetFilters);
    el('appsRefresh').addEventListener('click', () => load(true));
    el('appsCsv').addEventListener('click', exportCsv);
    el('appsExcel').addEventListener('click', exportExcel);
    el('appsChooseFace').addEventListener('click', () => selectApplicationType('yuz-yuze'));
    el('appsChooseOnline').addEventListener('click', () => selectApplicationType('online'));
    el('appsBackToModes').addEventListener('click', showTypeChooser);
    el('appsTabApplications').addEventListener('click', () => switchView('applications'));
    el('appsTabTeachers').addEventListener('click', () => switchView('teachers'));
    el('appsTabSchedule').addEventListener('click', () => switchView('schedule'));
    el('appsTabReports').addEventListener('click', () => switchView('reports'));
    ['reportsFrom', 'reportsTo', 'reportsTeacher', 'reportsStatus'].forEach((id) => el(id).addEventListener('change', renderReports));
    el('reportsSearch').addEventListener('input', renderReports);
    el('reportsHolidayDate').addEventListener('change', renderHolidayControls);
    el('reportsHolidaySave').addEventListener('click', saveHoliday);
    el('reportsHolidayList').addEventListener('click', (event) => {
      const button = event.target.closest('[data-holiday-date]');
      if (!button) return;
      el('reportsHolidayDate').value = button.dataset.holidayDate;
      renderHolidayControls();
    });
    el('reportsReset').addEventListener('click', resetReportFilters);
    el('reportsViewSwitch').addEventListener('click', (event) => {
      const button = event.target.closest('[data-report-view]');
      if (button) switchReportView(button.dataset.reportView);
    });
    el('reportsCsv').addEventListener('click', exportReportCsv);
    el('reportsExcel').addEventListener('click', exportReportExcel);
    el('reportsTableBody').addEventListener('change', (event) => {
      const select = event.target.closest('[data-attendance-edit]');
      if (select) updateAttendanceFromReport(select);
    });
    el('reportsStudentTableBody').addEventListener('click', (event) => {
      const button = event.target.closest('[data-attendance-message]');
      if (button) openAttendanceMessage(button.dataset.studentName, button.dataset.attendanceMessage, button.dataset.guardianPhone);
    });
    el('reportsStudentTableBody').addEventListener('change', (event) => {
      const input = event.target.closest('[data-warning-sent]');
      if (input) updateWarningMessageStatus(input);
    });
    ['programSearch', 'programDay', 'programTeacher', 'programSlot', 'programGender'].forEach((id) => {
      el(id).addEventListener(id === 'programSearch' ? 'input' : 'change', () => {
        if (id === 'programGender') renderProgramFilters();
        renderProgram();
      });
    });
    el('programReset').addEventListener('click', resetProgramFilters);
    el('programDemoSeed').addEventListener('click', seedDemoData);
    el('programDataTools').addEventListener('click', openDataManagement);
    el('programBoard').addEventListener('click', (event) => {
      const button = event.target.closest('[data-program-open]');
      if (button) openDetail(button.dataset.programOpen);
    });
    el('appsTeacherSearch').addEventListener('input', renderTeacherGrid);
    el('appsTeacherState').addEventListener('change', renderTeacherGrid);
    el('appsAddTeacher').addEventListener('click', () => openTeacherDialog(''));
    el('appsTeacherGrid').addEventListener('click', (event) => {
      const button = event.target.closest('[data-teacher-id]');
      if (button) openTeacherDialog(button.dataset.teacherId);
    });
    el('teacherForm').addEventListener('submit', saveTeacher);
    el('teacherDelete').addEventListener('click', deleteTeacher);
    el('teacherClose').addEventListener('click', closeTeacherDialog);
    el('teacherCancel').addEventListener('click', closeTeacherDialog);
    el('teacherPasswordToggle').addEventListener('click', () => {
      const input = el('teacherPassword');
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      el('teacherPasswordToggle').textContent = show ? 'Gizle' : 'Göster';
      el('teacherPasswordToggle').setAttribute('aria-label', show ? 'Şifreyi gizle' : 'Şifreyi göster');
    });
    el('appsClose').addEventListener('click', closeDetail);
    el('appsCancel').addEventListener('click', closeDetail);
    el('appsSaveReview').addEventListener('click', saveReview);
    el('appsDeleteApplication').addEventListener('click', deleteApplication);
    el('appsSaveAssignment').addEventListener('click', saveAssignment);
    el('appsRemoveAssignment').addEventListener('click', removeAssignment);
    el('appsOnlineTeacher').addEventListener('change', () => {
      const teacher = teacherOf(el('appsOnlineTeacher').value);
      const feedback = el('appsAssignmentFeedback');
      feedback.className = `assignment-feedback ${teacher ? 'is-ready' : ''}`;
      feedback.innerHTML = teacher ? `<strong>${escapeHtml(teacher.name)} seçildi.</strong><span>Öğretmen atamasını kaydet düğmesiyle onaylayın.</span>` : '<span>Öğrenci için bir öğretmen seçin.</span>';
    });
    el('appsStartDate').addEventListener('change', () => {
      const item = applications.find((record) => record.id === selectedId);
      if (item && item.applicationType === 'yuz-yuze') renderScheduleRows(item);
    });
    el('appsScheduleRows').addEventListener('click', (event) => {
      const toggle = event.target.closest('[data-extra-toggle]');
      const item = applications.find((record) => record.id === selectedId);
      if (!toggle || !item) return;
      const day = toggle.dataset.extraToggle;
      const row = draftSchedule[day];
      draftSchedule[day] = row.extra ? { teacherId: row.teacherId, slot: '' }
        : { teacherId: row.teacherId, slot: FLEXIBLE_SLOT, extra: true, lessonMode: 'online', endDate: '' };
      renderScheduleRows(item);
      el('appsScheduleRows').querySelector(`[data-extra-toggle="${day}"]`).focus({ preventScroll: true });
    });
    el('appsScheduleRows').addEventListener('change', (event) => {
      const item = applications.find((record) => record.id === selectedId);
      if (!item) return;
      if (event.target.matches('[data-schedule-teacher]')) {
        const day = event.target.dataset.scheduleTeacher;
        const row = draftSchedule[day];
        if (row.extra && event.target.value) row.teacherId = event.target.value;
        else draftSchedule[day] = { teacherId: event.target.value, slot: '' };
        renderScheduleRows(item);
      } else if (event.target.matches('[data-schedule-slot]')) {
        const day = event.target.dataset.scheduleSlot;
        draftSchedule[day].slot = event.target.value;
        renderScheduleRows(item);
      } else {
        const { extraTime, extraMode, extraEnd, extraStart, extraFinish } = event.target.dataset;
        const day = extraTime || extraMode || extraEnd || extraStart || extraFinish;
        const row = draftSchedule[day];
        if (!row?.extra) return;
        if (extraMode) row.lessonMode = event.target.value;
        if (extraEnd) row.endDate = event.target.value;
        if (extraStart) row.from = event.target.value;
        if (extraFinish) row.to = event.target.value;
        if (extraTime || extraStart || extraFinish) {
          row.slot = extraTime && event.target.value === 'free' ? FLEXIBLE_SLOT :
            row.from && row.to ? `${row.from}-${row.to}` : '';
        }
        if (extraTime) renderScheduleRows(item);
        else updateAssignmentFeedback(item);
      }
    });
    el('appsTableBody').addEventListener('click', (event) => {
      if (event.target.closest('.guardian-sent-toggle')) { event.stopPropagation(); return; }
      const teacherCopy = event.target.closest('[data-teacher-copy-id]');
      if (teacherCopy) { event.stopPropagation(); copyTeacherMessage(teacherCopy.dataset.teacherCopyId); return; }
      const copy = event.target.closest('[data-copy-id]');
      if (copy) { event.stopPropagation(); openGuardianMessage(copy.dataset.copyId); return; }
      const open = event.target.closest('[data-open-id]');
      if (open) { event.stopPropagation(); openDetail(open.dataset.openId); return; }
      const row = event.target.closest('tr[data-id]');
      if (row) openDetail(row.dataset.id);
    });
    el('appsTableBody').addEventListener('change', (event) => {
      const input = event.target.closest('[data-guardian-sent-id]');
      if (input) { event.stopPropagation(); setGuardianMessageSent(input.dataset.guardianSentId, input.checked, input); }
    });
    el('programBoard').addEventListener('click', (event) => {
      const button = event.target.closest('[data-program-print]');
      if (button) { event.stopPropagation(); printTeacherProgram(button.dataset.programPrint); }
      const open = event.target.closest('[data-program-open]');
      if (open) { event.stopPropagation(); openDetail(open.dataset.programOpen); }
    });
    window.addEventListener('afterprint', () => document.body.classList.remove('printing-teacher-program'));
    el('appsTableBody').addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('tr[data-id]')) {
        event.preventDefault(); openDetail(event.target.dataset.id);
      }
    });
    el('appsDialog').addEventListener('click', (event) => { if (event.target === el('appsDialog')) closeDetail(); });
    el('teacherDialog').addEventListener('click', (event) => { if (event.target === el('teacherDialog')) closeTeacherDialog(); });
    el('dataManagementClose').addEventListener('click', closeDataManagement);
    el('dataManagementDone').addEventListener('click', closeDataManagement);
    el('dataManagementDialog').addEventListener('click', (event) => {
      if (event.target === el('dataManagementDialog')) { closeDataManagement(); return; }
      const button = event.target.closest('[data-bulk-delete]');
      if (button) bulkDelete(button.dataset.bulkDelete, button);
    });
  });
})();
