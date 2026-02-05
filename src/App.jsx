import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldAlert, ShieldCheck, Settings, RefreshCw, Search, Server, ExternalLink,
  AlertTriangle, Calendar, Trash2, Plus, Bell, CheckCircle2, Mail, X,
  Loader2, Lock, Globe, User, MessageSquare, Send, FileText, CheckCircle, ChevronRight
} from 'lucide-react';
//import { initializeApp } from 'firebase/app';
//import { 
//getFirestore, collection, doc, setDoc, onSnapshot, query, updateDoc
//} from 'firebase/firestore';
//import { 
//getAuth, signInAnonymously, onAuthStateChanged, signInWithCustomToken 
//} from 'firebase/auth';

/**
 * CONFIGURATION UTILITY: 
 * แก้ไขปัญหา "import.meta" ไม่รองรับในบางสภาพแวดล้อมโดยการใช้การตรวจสอบที่ปลอดภัยขึ้น
 */
const getSafeEnv = (key) => {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      return import.meta.env[key];
    }
  } catch (e) { }
  return undefined;
};

// Default to true if VITE_USE_LOCAL_API is not explicitly set to 'false'
// However, the docker-compose sets it to true.
// If it's undefined (local dev without env file), we might want it true by default too, or false?
// The original code had `const USE_LOCAL_API = true;`
// Let's make it respect the env var, defaulting to true to match original behavior for now.
const envUseLocal = getSafeEnv('VITE_USE_LOCAL_API');
const USE_LOCAL_API = envUseLocal !== 'false';

const API_BASE_URL = getSafeEnv('VITE_API_BASE_URL') || 'http://localhost:3000/api';

const appId = getSafeEnv('VITE_APP_ID') || 'cve-monitor-prod';

const App = () => {
  const [user, setUser] = useState(null);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [osList, setOsList] = useState([]);
  const [cveData, setCveData] = useState([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [newOs, setNewOs] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [lastSync, setLastSync] = useState(null);
  const [notificationStatus, setNotificationStatus] = useState(null);

  const [smtpSettings, setSmtpSettings] = useState({ host: '', port: '587', username: '', password: '', sender: '', encryption: 'TLS' });
  const [notifySettings, setNotifySettings] = useState({ discordWebhook: '', lineToken: '' });
  const [messageTemplates, setMessageTemplates] = useState({
    discordTitle: '🚨 ตรวจพบช่องโหว่ใหม่: {{cveId}}',
    discordBody: 'พบช่องโหว่ความรุนแรงระดับ {{severity}} ในระบบ {{os}}\n\nรายละเอียด: {{description}}',
    lineMessage: '[CVE ALERT] พบช่องโหว่ {{cveId}} ระดับ {{severity}} บนระบบ {{os}}',
    emailSubject: 'แจ้งเตือนความปลอดภัย: {{cveId}} ({{os}})',
    emailBody: 'เรียน ทีมงานไอที,\n\nพบช่องโหว่ใหม่ดังนี้:\nรหัส: {{cveId}}\nระบบ: {{os}}\nความรุนแรง: {{severity}}\n\nรายละเอียด: {{description}}\nลิงก์ข้อมูลเพิ่มเติม: {{link}}'
  });

  const [isSaving, setIsSaving] = useState(false);

  // --- Auth & Data Loading ---


  const fetchDataFromLocalApi = async () => {
    try {
      const settingsResp = await fetch(`${API_BASE_URL}/settings`);
      const settings = await settingsResp.json();
      setOsList(settings.monitored_os?.items || []);
      setSmtpSettings(settings.smtp_settings || smtpSettings);
      setNotifySettings(settings.notification_config || notifySettings);
      setMessageTemplates(settings.message_templates || messageTemplates);

      const cveResp = await fetch(`${API_BASE_URL}/cves`);
      const cves = await cveResp.json();
      setCveData(cves);
    } catch (err) {
      console.error("Local API Error:", err);
    }
  };

  useEffect(() => {
    if (USE_LOCAL_API) {
      fetchDataFromLocalApi();
    }
  }, []);

  useEffect(() => {
    if (!user || USE_LOCAL_API) return;
    const settingsRef = collection(db, 'artifacts', appId, 'users', user.uid, 'settings');
    const unsubSettings = onSnapshot(query(settingsRef), (snapshot) => {
      snapshot.docs.forEach(doc => {
        if (doc.id === 'monitored_os') { setOsList(doc.data().items || []); setLastSync(doc.data().lastSync || null); }
        if (doc.id === 'smtp_settings') setSmtpSettings(doc.data());
        if (doc.id === 'notification_config') setNotifySettings(doc.data());
        if (doc.id === 'message_templates') setMessageTemplates(doc.data());
      });
    });
    const cveRef = collection(db, 'artifacts', appId, 'users', user.uid, 'cves');
    const unsubCve = onSnapshot(query(cveRef), (snapshot) => {
      setCveData(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    });
    return () => { unsubSettings(); unsubCve(); };
  }, [user]);

  const handleSaveDoc = async (id, data) => {
    setIsSaving(true);
    try {
      if (USE_LOCAL_API) {
        await fetch(`${API_BASE_URL}/settings/${id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
      } else if (user) {
        await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'settings', id), data);
      }
      setNotificationStatus("บันทึกข้อมูลสำเร็จ");
    } catch (e) {
      setNotificationStatus("บันทึกไม่สำเร็จ");
    } finally {
      setIsSaving(false);
      setTimeout(() => setNotificationStatus(null), 3000);
    }
  };

  const parseTemplate = (template, cve) => {
    if (!template) return '';
    return template
      .replace(/{{cveId}}/g, cve.cveId).replace(/{{os}}/g, cve.os)
      .replace(/{{severity}}/g, cve.severity).replace(/{{description}}/g, cve.description)
      .replace(/{{link}}/g, `https://nvd.nist.gov/vuln/detail/${cve.cveId}`);
  };

  const notifyAll = async (cve, emails) => {
    if (notifySettings.discordWebhook) {
      const colorMap = { 'CRITICAL': 15158332, 'HIGH': 15105536, 'MEDIUM': 16776960 };
      await fetch(notifySettings.discordWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          embeds: [{
            title: parseTemplate(messageTemplates.discordTitle, cve),
            description: parseTemplate(messageTemplates.discordBody, cve),
            color: colorMap[cve.severity] || 3447003,
            timestamp: new Date().toISOString()
          }]
        })
      }).catch(console.error);
    }
  };

  const fetchCveData = async (force = false) => {
    if (isSyncing) return;
    const now = Date.now();
    if (!force && lastSync && (now - lastSync < 24 * 60 * 60 * 1000)) return;

    setIsSyncing(true);
    setNotificationStatus("กำลังซิงค์ข้อมูล...");
    try {
      const mockNew = [];
      for (const os of osList) {
        const id = `CVE-2025-${Math.floor(Math.random() * 9000) + 1000}`;
        if (!cveData.some(c => c.cveId === id)) {
          const cve = { cveId: id, os: os.name, severity: 'HIGH', description: `Security issue found in ${os.name}`, publishedDate: new Date().toISOString() };
          mockNew.push({ data: cve, emails: os.emails });
        }
      }

      for (const item of mockNew) {
        if (USE_LOCAL_API) {
          await fetch(`${API_BASE_URL}/cves`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item.data) });
        } else if (user) {
          await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'cves', item.data.cveId), item.data);
        }
        await notifyAll(item.data, item.emails);
      }

      const syncData = { items: osList, lastSync: now };
      if (USE_LOCAL_API) {
        await fetch(`${API_BASE_URL}/settings/monitored_os`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(syncData) });
      } else if (user) {
        await setDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'settings', 'monitored_os'), syncData, { merge: true });
      }
    } finally {
      setIsSyncing(false);
      setTimeout(() => setNotificationStatus(null), 3000);
    }
  };

  const handleAddOs = async () => {
    if (!newOs.trim()) return;
    const updated = [...osList, { name: newOs.trim(), emails: [] }];
    setOsList(updated);
    await handleSaveDoc('monitored_os', { items: updated, lastSync });
    setNewOs('');
  };

  const handleDeleteOs = async (index) => {
    const updated = osList.filter((_, i) => i !== index);
    setOsList(updated);
    await handleSaveDoc('monitored_os', { items: updated, lastSync });
  };

  const handleAddEmail = async (osIdx, email) => {
    if (!email.includes('@')) return;
    const updated = [...osList];
    if (!updated[osIdx].emails.includes(email)) {
      updated[osIdx].emails.push(email);
      setOsList(updated);
      await handleSaveDoc('monitored_os', { items: updated, lastSync });
    }
  };

  const handleRemoveEmail = async (osIdx, eIdx) => {
    const updated = [...osList];
    updated[osIdx].emails.splice(eIdx, 1);
    setOsList(updated);
    await handleSaveDoc('monitored_os', { items: updated, lastSync });
  };

  const stats = useMemo(() => ({
    total: cveData.length,
    critical: cveData.filter(c => c.severity === 'CRITICAL').length,
    high: cveData.filter(c => c.severity === 'HIGH').length
  }), [cveData]);

  const filteredCves = useMemo(() => {
    return cveData
      .filter(c => c.cveId.toLowerCase().includes(searchQuery.toLowerCase()) || c.os.toLowerCase().includes(searchQuery.toLowerCase()))
      .sort((a, b) => new Date(b.publishedDate) - new Date(a.publishedDate));
  }, [cveData, searchQuery]);

  return (
    <div className="min-h-screen bg-slate-50 flex text-slate-900 font-sans">
      {/* Sidebar */}
      <aside className="w-64 bg-white border-r p-6 flex flex-col gap-6">
        <div className="flex items-center gap-2 px-2 text-indigo-600 font-bold text-xl">
          <ShieldAlert size={28} /> <span>CVE Guard</span>
        </div>
        <nav className="flex flex-col gap-1">
          {[
            { id: 'dashboard', label: 'แดชบอร์ด', icon: ShieldCheck },
            { id: 'monitor', label: 'รายการช่องโหว่', icon: Server },
            { id: 'settings', label: 'จัดการระบบเป้าหมาย', icon: Settings },
            { id: 'notifications', label: 'ช่องทางการแจ้งเตือน', icon: Bell },
            { id: 'templates', label: 'ปรับแต่งข้อความ', icon: FileText },
            { id: 'smtp', label: 'ตั้งค่า SMTP', icon: Mail },
          ].map(t => (
            <button key={t.id} onClick={() => setActiveTab(t.id)} className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all ${activeTab === t.id ? 'bg-indigo-600 text-white shadow-lg' : 'text-slate-600 hover:bg-slate-100'}`}>
              <t.icon size={18} /> {t.label}
            </button>
          ))}
        </nav>
        {notificationStatus && (
          <div className="mt-4 p-3 bg-indigo-50 text-indigo-700 text-[10px] font-bold rounded-lg flex items-center gap-2">
            <Bell size={12} /> {notificationStatus}
          </div>
        )}
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-8 overflow-y-auto">
        <header className="flex justify-between items-center mb-8">
          <div>
            <h2 className="text-2xl font-bold text-slate-800 capitalize tracking-tight">
              {activeTab === 'dashboard' && 'แดชบอร์ด'}
              {activeTab === 'monitor' && 'รายการความเสี่ยง'}
              {activeTab === 'settings' && 'การตั้งค่าระบบเป้าหมาย'}
              {activeTab === 'notifications' && 'ช่องทางการแจ้งเตือน'}
              {activeTab === 'templates' && 'ปรับแต่งข้อความ'}
              {activeTab === 'smtp' && 'ตั้งค่า SMTP'}
            </h2>
            <p className="text-slate-500 text-sm">จัดการความปลอดภัยและเฝ้าระวังภัยคุกคาม</p>
          </div>
          <div className="flex items-center gap-4">
            <button onClick={() => fetchCveData(true)} disabled={isSyncing} className="bg-white border text-indigo-600 px-6 py-2.5 rounded-xl font-bold shadow-sm flex items-center gap-2 hover:bg-indigo-50 transition-all">
              {isSyncing ? <Loader2 size={18} className="animate-spin" /> : <RefreshCw size={18} />}
              {isSyncing ? 'ซิงค์ข้อมูล...' : 'Sync Now'}
            </button>
            <div className="relative w-64">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-300" size={18} />
              <input type="text" placeholder="ค้นหา..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full pl-12 pr-4 py-2.5 bg-white border rounded-xl text-sm" />
            </div>
          </div>
        </header>

        {/* Dashboard Tab */}
        {activeTab === 'dashboard' && (
          <>
            <div className="grid grid-cols-3 gap-6">
              <div className="bg-white p-6 rounded-2xl border shadow-sm">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">ช่องโหว่ทั้งหมด</p>
                <p className="text-4xl font-black text-indigo-600 mt-2">{stats.total}</p>
              </div>
              <div className="bg-white p-6 rounded-2xl border shadow-sm border-l-4 border-l-red-500">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">ระดับวิกฤต</p>
                <p className="text-4xl font-black text-red-600 mt-2">{stats.critical}</p>
              </div>
              <div className="bg-white p-6 rounded-2xl border shadow-sm border-l-4 border-l-orange-500">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">ความเสี่ยงสูง</p>
                <p className="text-4xl font-black text-orange-600 mt-2">{stats.high}</p>
              </div>
            </div>

            <div className="mt-8">
              <h3 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
                <Server className="text-indigo-600" size={20} /> ระบบที่เฝ้าระวัง ({osList.length})
              </h3>
              {osList.length === 0 ? (
                <div className="p-8 text-center border-2 border-dashed rounded-2xl text-slate-400 bg-slate-50">
                  <p>ยังไม่มีระบบที่เฝ้าระวัง</p>
                  <button onClick={() => setActiveTab('settings')} className="mt-4 text-indigo-600 font-bold hover:underline">
                    ไปที่หน้าตั้งค่าเพื่อเพิ่มระบบ
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {osList.map((os, idx) => {
                    const osCves = cveData.filter(c => c.os === os.name);
                    const critical = osCves.filter(c => c.severity === 'CRITICAL').length;
                    const high = osCves.filter(c => c.severity === 'HIGH').length;

                    return (
                      <div key={idx} className="bg-white p-6 rounded-2xl border shadow-sm hover:shadow-md transition-shadow">
                        <div className="flex justify-between items-start mb-4">
                          <div>
                            <h4 className="font-bold text-lg text-slate-800">{os.name}</h4>
                            <div className="flex items-center gap-2 mt-2 text-xs font-bold text-slate-500 uppercase tracking-widest">
                              <Mail size={12} />
                              <span>{os.emails?.length || 0} ผู้รับแจ้งเตือน</span>
                            </div>
                          </div>
                          <div className="bg-slate-100 text-slate-600 p-2 rounded-xl">
                            <Server size={20} />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3 pt-4 border-t border-slate-100">
                          <div className="text-center p-2 rounded-lg bg-red-50 text-red-700">
                            <p className="text-xs font-bold uppercase">Critical</p>
                            <p className="text-xl font-black">{critical}</p>
                          </div>
                          <div className="text-center p-2 rounded-lg bg-orange-50 text-orange-700">
                            <p className="text-xs font-bold uppercase">High</p>
                            <p className="text-xl font-black">{high}</p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {/* Monitor Tab */}
        {activeTab === 'monitor' && (
          <div className="bg-white rounded-[32px] border shadow-sm overflow-hidden">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-[10px] font-bold text-slate-500 uppercase tracking-widest border-b">
                <tr>
                  <th className="px-8 py-5 text-left">รหัส CVE</th>
                  <th className="px-8 py-5 text-left">ระบบเป้าหมาย</th>
                  <th className="px-8 py-5 text-left">ระดับความรุนแรง</th>
                  <th className="px-8 py-5 text-right">ลิงก์ข้อมูล</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 text-sm">
                {filteredCves.map(cve => (
                  <tr key={cve.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-8 py-4 font-bold text-slate-900">{cve.cveId}</td>
                    <td className="px-8 py-4 font-medium">{cve.os}</td>
                    <td className="px-8 py-4">
                      <span className={`px-2 py-1 rounded text-[10px] font-black uppercase ${cve.severity === 'CRITICAL' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'}`}>{cve.severity}</span>
                    </td>
                    <td className="px-8 py-4 text-right">
                      <a href={`https://nvd.nist.gov/vuln/detail/${cve.cveId}`} target="_blank" className="text-indigo-400 hover:text-indigo-600 transition-colors"><ExternalLink size={18} className="inline" /></a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Settings Tab */}
        {activeTab === 'settings' && (
          <div className="bg-white p-8 rounded-3xl border shadow-sm space-y-8 max-w-4xl">
            <div className="flex gap-4">
              <input type="text" value={newOs} onChange={e => setNewOs(e.target.value)} placeholder="เพิ่มระบบปฏิบัติการ (เช่น Ubuntu 24.04)..." className="flex-1 px-5 py-3 border rounded-2xl outline-none focus:ring-2 focus:ring-indigo-100" />
              <button onClick={handleAddOs} className="bg-indigo-600 text-white px-8 py-3 rounded-2xl font-bold flex items-center gap-2 shadow-lg shadow-indigo-100"><Plus size={18} /> ADD</button>
            </div>
            <div className="space-y-4">
              {osList.map((os, idx) => (
                <div key={idx} className="p-6 border rounded-2xl space-y-4 relative group">
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-3">
                      <Server className="text-indigo-600" />
                      <h4 className="font-bold text-lg">{os.name}</h4>
                    </div>
                    <button onClick={() => handleDeleteOs(idx)} className="text-slate-300 hover:text-red-500 transition-colors"><Trash2 size={20} /></button>
                  </div>
                  <div className="bg-slate-50 p-6 rounded-xl space-y-4 border">
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">อีเมลที่รับแจ้งเตือนสำหรับระบบนี้</p>
                    <div className="flex flex-wrap gap-2">
                      {os.emails.map((e, ei) => (
                        <span key={ei} className="bg-white border border-slate-200 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 text-slate-600">
                          {e} <button onClick={() => handleRemoveEmail(idx, ei)} className="text-slate-400 hover:text-red-500"><X size={14} /></button>
                        </span>
                      ))}
                    </div>
                    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); handleAddEmail(idx, e.target.m.value); e.target.m.value = ''; }}>
                      <input name="m" type="email" placeholder="กรอกอีเมล..." className="flex-1 px-4 py-2 bg-white border rounded-xl text-xs outline-none" />
                      <button type="submit" className="bg-slate-900 text-white px-6 py-2 rounded-xl text-[10px] font-black uppercase">เพิ่มอีเมล</button>
                    </form>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Notifications Tab */}
        {activeTab === 'notifications' && (
          <div className="max-w-3xl space-y-6">
            <div className="bg-white p-8 rounded-3xl border shadow-sm space-y-8">
              <div className="flex items-center gap-3 border-b pb-6">
                <div className="bg-indigo-50 p-3 rounded-2xl text-indigo-600"><Globe size={24} /></div>
                <div>
                  <h3 className="text-lg font-bold">API Integration</h3>
                  <p className="text-slate-400 text-xs">เชื่อมต่อช่องทางการแจ้งเตือนหลัก</p>
                </div>
              </div>
              <div className="space-y-6">
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Discord Webhook URL</label>
                  <input type="text" value={notifySettings.discordWebhook} onChange={e => setNotifySettings({ ...notifySettings, discordWebhook: e.target.value })} placeholder="https://discord.com/api/webhooks/..." className="w-full px-4 py-3 border rounded-2xl bg-slate-50 outline-none focus:bg-white text-sm" />
                </div>
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">LINE Notify Token</label>
                  <input type="password" value={notifySettings.lineToken} onChange={e => setNotifySettings({ ...notifySettings, lineToken: e.target.value })} placeholder="ระบุ Token ของ LINE Notify" className="w-full px-4 py-3 border rounded-2xl bg-slate-50 outline-none focus:bg-white text-sm" />
                </div>
              </div>
              <button onClick={() => handleSaveDoc('notification_config', notifySettings)} disabled={isSaving} className="w-full bg-indigo-600 text-white font-bold py-4 rounded-2xl shadow-xl shadow-indigo-100 hover:bg-indigo-700 transition-all">
                {isSaving ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่าการแจ้งเตือน'}
              </button>
            </div>
          </div>
        )}

        {/* Templates Tab */}
        {activeTab === 'templates' && (
          <div className="max-w-4xl space-y-6">
            <div className="bg-white p-8 rounded-3xl border shadow-sm space-y-8">
              <div className="flex justify-between items-center border-b pb-6">
                <h3 className="text-lg font-bold">เทมเพลตข้อความ</h3>
                <div className="flex gap-2">
                  {['{{cveId}}', '{{os}}', '{{severity}}'].map(t => (
                    <span key={t} className="text-[10px] font-mono font-bold bg-slate-100 px-2 py-1 rounded-lg text-slate-500 border border-slate-200">{t}</span>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-8">
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Discord Format</label>
                  <input type="text" value={messageTemplates.discordTitle} onChange={e => setMessageTemplates({ ...messageTemplates, discordTitle: e.target.value })} className="w-full px-4 py-3 border rounded-2xl bg-slate-50 text-sm font-bold" placeholder="หัวข้อ" />
                  <textarea rows="3" value={messageTemplates.discordBody} onChange={e => setMessageTemplates({ ...messageTemplates, discordBody: e.target.value })} className="w-full px-4 py-3 border rounded-2xl bg-slate-50 text-sm" placeholder="รายละเอียด" />
                </div>
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-widest font-sans">LINE Notify Format</label>
                  <textarea rows="2" value={messageTemplates.lineMessage} onChange={e => setMessageTemplates({ ...messageTemplates, lineMessage: e.target.value })} className="w-full px-4 py-3 border rounded-2xl bg-slate-50 text-sm font-bold" />
                </div>
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-widest">Email Format</label>
                  <input type="text" value={messageTemplates.emailSubject} onChange={e => setMessageTemplates({ ...messageTemplates, emailSubject: e.target.value })} className="w-full px-4 py-3 border rounded-2xl bg-slate-50 text-sm font-bold" />
                  <textarea rows="5" value={messageTemplates.emailBody} onChange={e => setMessageTemplates({ ...messageTemplates, emailBody: e.target.value })} className="w-full px-4 py-3 border rounded-2xl bg-slate-50 text-[11px] font-mono" />
                </div>
              </div>
              <button onClick={() => handleSaveDoc('message_templates', messageTemplates)} className="w-full bg-slate-900 text-white font-bold py-4 rounded-2xl shadow-xl hover:bg-black transition-all">
                บันทึกเทมเพลตข้อความทั้งหมด
              </button>
            </div>
          </div>
        )}

        {/* SMTP Tab */}
        {activeTab === 'smtp' && (
          <div className="max-w-2xl bg-white p-8 rounded-3xl border shadow-sm space-y-8">
            <h3 className="text-lg font-bold flex items-center gap-3 tracking-tight"><Mail className="text-indigo-600" size={24} /> ตั้งค่าเซิร์ฟเวอร์ SMTP</h3>
            <div className="grid grid-cols-2 gap-6">
              <div className="space-y-2 col-span-2 md:col-span-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">SMTP Host</label>
                <input type="text" value={smtpSettings.host} onChange={e => setSmtpSettings({ ...smtpSettings, host: e.target.value })} placeholder="smtp.gmail.com" className="w-full px-4 py-2.5 border rounded-xl bg-slate-50 text-sm font-bold" />
              </div>
              <div className="space-y-2 col-span-2 md:col-span-1">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Port</label>
                <input type="text" value={smtpSettings.port} onChange={e => setSmtpSettings({ ...smtpSettings, port: e.target.value })} placeholder="587" className="w-full px-4 py-2.5 border rounded-xl bg-slate-50 text-sm font-bold" />
              </div>
              <div className="space-y-2">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Username</label>
                <input type="text" value={smtpSettings.username} onChange={e => setSmtpSettings({ ...smtpSettings, username: e.target.value })} className="w-full px-4 py-2.5 border rounded-xl bg-slate-50 text-sm font-bold" />
              </div>
              <div className="space-y-2">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Password</label>
                <input type="password" value={smtpSettings.password} onChange={e => setSmtpSettings({ ...smtpSettings, password: e.target.value })} className="w-full px-4 py-2.5 border rounded-xl bg-slate-50 text-sm font-bold" />
              </div>
            </div>
            <button onClick={() => handleSaveDoc('smtp_settings', smtpSettings)} className="w-full bg-indigo-600 text-white font-bold py-4 rounded-2xl shadow-xl shadow-indigo-100 transition-all">บันทึกการตั้งค่า SMTP</button>
          </div>
        )}
      </main>
    </div>
  );
};
// ...existing code...
// remove any top-level initializeApp/getAuth/getFirestore calls
// ...existing code...

export default App;