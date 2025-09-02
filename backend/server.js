const express = require("express");
const cors = require("cors");
const bodyParser = require("body-parser");
const { OAuth2Client } = require("google-auth-library");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const { google } = require("googleapis");

dotenv.config();
const app = express();
const PORT = process.env.PORT || 5000;

const CLIENT_ID = process.env.CLIENT_ID_KEY;
const CLIENT_SECRET = process.env.CLIENT_SECRET_KEY;
const REDIRECT_URI = process.env.REDIRECT_URI; // e.g. http://localhost:5000/auth/callback

const client = new OAuth2Client(CLIENT_ID);

app.use(cors());
app.use(bodyParser.json());

// 🔹 Connect MongoDB
mongoose.connect(process.env.MONGO_URI, {
  useNewUrlParser: true,
  useUnifiedTopology: true,
});

// 🔹 Business schema
const businessSchema = new mongoose.Schema({
  email: String, // Google account email
  description: String,
  posts: [{ title: String, content: String }],
  reviews: [{ user: String, rating: Number, comment: String }],
  hours: Object,
  services: [String],
  googleTokens: Object, // access_token & refresh_token store karne ke liye
});

const Business = mongoose.model("Business", businessSchema);

// ✅ Pehla wala route — Bilkul same
app.post("/verify-token", async (req, res) => {
  try {
    const { token } = req.body;

    const ticket = await client.verifyIdToken({
      idToken: token,
      audience: CLIENT_ID,
    });

    const payload = ticket.getPayload();
    const email = payload.email;

    let business = await Business.findOne({ email });

    if (!business) {
      business = new Business({
        email,
        description: "Welcome! Add your business details here.",
        posts: [],
        reviews: [],
        hours: {
          monday: "Closed",
          tuesday: "Closed",
          wednesday: "Closed",
          thursday: "Closed",
          friday: "Closed",
          saturday: "Closed",
          sunday: "Closed",
        },
        services: [],
      });
      await business.save();
    }

    res.json({
      success: true,
      user: {
        name: payload.name,
        email: payload.email,
        picture: payload.picture,
      },
      business,
    });
  } catch (error) {
    console.error("Error verifying token:", error);
    res.status(401).json({ success: false, message: "Invalid token" });
  }
});


// 🔹 Step 1: OAuth URL generate (frontend is URL par redirect karega)
app.get("/auth/google", (req, res) => {
  const oauth2Client = new google.auth.OAuth2(
    CLIENT_ID,
    CLIENT_SECRET,
    REDIRECT_URI
  );

  const scopes = ["https://www.googleapis.com/auth/business.manage"];

  const url = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: scopes,
  });

  res.json({ url });
});

// 🔹 Step 2: Callback route (Google se code milega)
app.get("/auth/callback", async (req, res) => {
  const code = req.query.code;

  try {
    const oauth2Client = new google.auth.OAuth2(
      CLIENT_ID,
      CLIENT_SECRET,
      REDIRECT_URI
    );

    const { tokens } = await oauth2Client.getToken(code);

    // Access token & refresh token mil gaya
    oauth2Client.setCredentials(tokens);

    // User info fetch karo
    const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
    const userInfo = await oauth2.userinfo.get();
    const email = userInfo.data.email;

    // DB me save/update karo
    let business = await Business.findOne({ email });
    if (!business) {
      business = new Business({ email });
    }
    business.googleTokens = tokens;
    await business.save();

    res.json({ success: true, message: "Google Business account linked!", email });
  } catch (error) {
    console.error("OAuth callback error:", error);
    res.status(500).json({ success: false, error: "Failed to authenticate" });
  }
});
// 🔹 Step 3: Fetch Google Business Data (accounts + locations)
app.get("/business-data/:email", async (req, res) => {
  try {
    const email = req.params.email;
    const business = await Business.findOne({ email });

    if (!business || !business.googleTokens) {
      return res.status(404).json({ success: false, message: "No Google Business account linked" });
    }

    const oauth2Client = new google.auth.OAuth2(
      CLIENT_ID,
      CLIENT_SECRET,
      REDIRECT_URI
    );
    oauth2Client.setCredentials(business.googleTokens);

    // ✅ Accounts API
    const accountsApi = google.mybusinessbusinessinformation({
      version: "v1",
      auth: oauth2Client,
    });

    const accounts = await accountsApi.accounts.list();

    if (!accounts.data.accounts || accounts.data.accounts.length === 0) {
      return res.status(404).json({ success: false, message: "No accounts found" });
    }

    const accountId = accounts.data.accounts[0].name; // e.g. "accounts/1234567890"

    // ✅ Locations API
    const locationsApi = google.mybusinessbusinessinformation({
      version: "v1",
      auth: oauth2Client,
    });

    const locations = await locationsApi.accounts.locations.list({
      parent: accountId,
    });

    res.json({
      success: true,
      account: accounts.data.accounts[0],
      locations: locations.data.locations, // Yahan "Imperium Media" aayega
    });
  } catch (error) {
    console.error("Error fetching business data:", error.response?.data || error.message);
    res.status(500).json({ success: false, error: "Failed to fetch business data" });
  }
});


app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
