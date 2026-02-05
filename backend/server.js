import express from "express";
import cors from "cors";
import mongoose from "mongoose";

const app = express();
app.use(cors({ origin: ["http://localhost:5173", "http://localhost:8080"] }));
app.use(express.json());

// Schemas
const SettingSchema = new mongoose.Schema({
  _id: String, // 'monitored_os', 'smtp_settings', etc.
  data: mongoose.Schema.Types.Mixed
});
const Setting = mongoose.model("Setting", SettingSchema);

const CveSchema = new mongoose.Schema({
  cveId: { type: String, unique: true },
  os: String,
  severity: String,
  description: String,
  publishedDate: Date,
  // store extra fields if needed
}, { strict: false });
const Cve = mongoose.model("Cve", CveSchema);

// Defaults
const DEFAULT_SETTINGS = {
  monitored_os: { items: [], lastSync: null },
  smtp_settings: { host: "", port: "587", username: "", password: "", sender: "", encryption: "TLS" },
  notification_config: { discordWebhook: "", lineToken: "" },
  message_templates: {
    discordTitle: '🚨 ตรวจพบช่องโหว่ใหม่: {{cveId}}',
    discordBody: 'พบช่องโหว่ความรุนแรงระดับ {{severity}} ในระบบ {{os}}\n\nรายละเอียด: {{description}}',
    lineMessage: '[CVE ALERT] พบช่องโหว่ {{cveId}} ระดับ {{severity}} บนระบบ {{os}}',
    emailSubject: 'แจ้งเตือนความปลอดภัย: {{cveId}} ({{os}})',
    emailBody: 'เรียน ทีมงานไอที,\n\nพบช่องโหว่ใหม่ดังนี้:\nรหัส: {{cveId}}\nระบบ: {{os}}\nความรุนแรง: {{severity}}\n\nรายละเอียด: {{description}}\nลิงก์ข้อมูลเพิ่มเติม: {{link}}'
  }
};

// Initialize Defaults
const initDefaults = async () => {
  console.log("⚙️  Initializing default settings...");
  try {
    for (const [key, val] of Object.entries(DEFAULT_SETTINGS)) {
      const exists = await Setting.findById(key);
      if (!exists) {
        console.log(`   - Creating default: ${key}`);
        await Setting.create({ _id: key, data: val });
      } else {
        console.log(`   - Found existing: ${key}`);
      }
    }
    console.log("✅ Defaults initialization complete");
  } catch (err) {
    console.error("❌ Error initializing defaults:", err);
  }
};

// MongoDB Connection
const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017/cve_guard";
mongoose.connect(MONGO_URI)
  .then(() => {
    console.log("✅ Connected to MongoDB");
    initDefaults();
  })
  .catch(err => console.error("❌ MongoDB connection error:", err));
app.get("/api/settings", async (req, res) => {
  try {
    const all = await Setting.find({});
    const result = {};
    all.forEach(doc => result[doc._id] = doc.data);
    // Merge with defaults to ensure all keys exist
    res.json({ ...DEFAULT_SETTINGS, ...result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/settings/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const updated = await Setting.findByIdAndUpdate(
      id,
      { $set: { data: req.body } },
      { new: true, upsert: true }
    );
    res.json({ ok: true, id, saved: updated.data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ✅ cves
app.get("/api/cves", async (req, res) => {
  try {
    const cves = await Cve.find({}).sort({ publishedDate: -1 });
    res.json(cves);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/cves", async (req, res) => {
  const data = req.body ?? {};
  if (!data.cveId) return res.status(400).json({ error: "Missing cveId" });

  try {
    await Cve.findOneAndUpdate(
      { cveId: data.cveId },
      data,
      { upsert: true, new: true }
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// health
app.get("/api/health", (req, res) => res.json({ ok: true }));

app.listen(3000, () => console.log("API running on 3000"));