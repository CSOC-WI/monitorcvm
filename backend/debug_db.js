import mongoose from "mongoose";

const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017/cve_guard";

// Schemas
const SettingSchema = new mongoose.Schema({ _id: String, data: mongoose.Schema.Types.Mixed });
const Setting = mongoose.model("Setting", SettingSchema);

async function inspectAndSeed() {
    try {
        await mongoose.connect(MONGO_URI);
        console.log("Connected to MongoDB.");

        const cols = await mongoose.connection.db.listCollections().toArray();
        console.log("Collections:", cols.map(c => c.name));

        const settingsCount = await Setting.countDocuments();
        console.log(`Settings count: ${settingsCount}`);

        if (settingsCount === 0) {
            console.log("Settings collection is empty! initDefaults failed?");
        } else {
            const osSetting = await Setting.findById('monitored_os');
            console.log("OS Setting:", JSON.stringify(osSetting, null, 2));

            if (osSetting && (!osSetting.data.items || osSetting.data.items.length === 0)) {
                console.log("OS list is empty. Seeding example data...");
                await Setting.findByIdAndUpdate('monitored_os', {
                    $set: { 'data.items': [{ name: "Example Server (Seeded)", emails: [] }] }
                });
                console.log("Seeded 'Example Server'.");
            }
        }
    } catch (e) {
        console.error("Error:", e);
    } finally {
        await mongoose.disconnect();
    }
}

inspectAndSeed();
