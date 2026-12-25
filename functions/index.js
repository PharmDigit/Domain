const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const {
  getFirestore,
  FieldValue,
  Timestamp,
} = require("firebase-admin/firestore");
const Stripe = require("stripe");

initializeApp();

const db = getFirestore();

const STRIPE_SECRET_KEY = defineSecret("STRIPE_SECRET_KEY");
const STRIPE_WEBHOOK_SECRET = defineSecret("STRIPE_WEBHOOK_SECRET");

// Every price the server will sell. "app" decides which pass it unlocks and where the buyer returns.
//   qbank     -> Firestore entitlements/{uid}            (PharmDosage Q-Bank, unchanged)
//   pharmcalc -> Firestore pharmcalc_entitlements/{uid}  (PharmCalculation)
//   pharmpk   -> Firestore pharmpk_entitlements/{uid}    (PharmPK)
//   pharmrx   -> Firestore pharmrx_entitlements/{uid}    (PharmRx)
//   pharmtherapy -> Firestore pharmtherapy_entitlements/{uid} (PharmTherapy)
//   pharmaction -> Firestore pharmaction_entitlements/{uid} (PharmAction, Principles of Drug Action)
//   pharmcrush -> Firestore pharmcrush_entitlements/{uid} (PharmCrush game, top300medications.com)
//   pharmbiochem -> Firestore pharmbiochem_entitlements/{uid} (PharmBiochem)
//   pharmactionadv -> Firestore pharmactionadv_entitlements/{uid} (PharmAction Advanced)
//   pharmqbank -> Firestore pharmqbank_entitlements/{uid} (PharmacyQBank, pharmacyqbank.com)
//                 per-bank passes: one doc per user, one nested field per bank
// Older prices stay in this list so past purchases and late webhook retries keep working.
const PRICES = {
  // PharmDigit Bundle: all 10 pharmdigit.com apps
  "price_1UqGYiRpvhB9DoxSSJJB2sxK": { app: "bundle", planType: "semester" }, // $99.99
  "price_1UqGZORpvhB9DoxS9wSFWMHB": { app: "bundle", planType: "lifetime" }, // $199.99
  "price_1UqbvSRpvhB9DoxS1sFzK9dA": { app: "bundle", planType: "semester" }, // $129.99
  "price_1UqbulRpvhB9DoxS0YwnIknE": { app: "bundle", planType: "lifetime" }, // $249.99
  // 药考题铺 (pharmdigit.com/yaokao/): 药学专业知识（二）, 12 months
  "price_1Umx7PRpvhB9DoxSLLLMdD5P": { app: "yaokao", bank: "y2", planType: "annual" },
  // 药学专业知识（一）, 12 months
  "price_1UnPwbRpvhB9DoxSupNqMbQ4": { app: "yaokao", bank: "y1", planType: "annual" },
  // 药事管理与法规, 12 months
  "price_1UnR16RpvhB9DoxS6emhVYFH": { app: "yaokao", bank: "fg", planType: "annual" },
  // 药学综合知识与技能, 12 months
  "price_1UnRDPRpvhB9DoxS0RpwXtvq": { app: "yaokao", bank: "zh", planType: "annual" },
  // 四科全套, 12 months
  "price_1UnRNvRpvhB9DoxSdglglBwd": { app: "yaokao", bank: "all", planType: "annual" },
  // PharmDosage Q-Bank (unchanged)
  "price_1UO8biRpvhB9DoxSXlzJDynA": { app: "qbank", planType: "semester" },
  "price_1UO8c7RpvhB9DoxSkXL2gKFP": { app: "qbank", planType: "lifetime" },
  "price_1UqGRSRpvhB9DoxS0g63snyO": { app: "qbank", planType: "semester" }, // $29.99 (Dec 2026)
  "price_1UqGS2RpvhB9DoxS69KZbg9e": { app: "qbank", planType: "lifetime" }, // $59.99 (Dec 2026)
  // PharmCalculation
  "price_1UQD4fRpvhB9DoxSCImf37ZJ": { app: "pharmcalc", planType: "semester" },
  "price_1UQD50RpvhB9DoxSub7bPaWY": { app: "pharmcalc", planType: "lifetime" },
  "price_1UngvjRpvhB9DoxSuajXpsaV": { app: "pharmcalc", planType: "semester" },
  "price_1UngwsRpvhB9DoxSOPHs0jPh": { app: "pharmcalc", planType: "lifetime" },
  "price_1UqGN8RpvhB9DoxS7zoCUHAL": { app: "pharmcalc", planType: "semester" }, // $29.99 (Dec 2026)
  "price_1UqGNlRpvhB9DoxSKCCTGjgj": { app: "pharmcalc", planType: "lifetime" }, // $59.99 (Dec 2026)
  // PharmPK
  "price_1UQD5NRpvhB9DoxStncvt7Bd": { app: "pharmpk", planType: "semester" },
  "price_1UQD5fRpvhB9DoxStv3S00pY": { app: "pharmpk", planType: "lifetime" },
  "price_1UqGShRpvhB9DoxSzsCShnPp": { app: "pharmpk", planType: "semester" }, // $29.99 (Dec 2026)
  "price_1UqGTMRpvhB9DoxSsO1mzaaC": { app: "pharmpk", planType: "lifetime" }, // $59.99 (Dec 2026)
  // PharmRx
  "price_1URIjQRpvhB9DoxSnUD9gyFK": { app: "pharmrx", planType: "semester" },
  "price_1URIkzRpvhB9DoxSx5dFGyK4": { app: "pharmrx", planType: "lifetime" },
  // PharmTherapy
  "price_1USnWTRpvhB9DoxS6JilWji8": { app: "pharmtherapy", planType: "semester" },
  "price_1USnX3RpvhB9DoxSv49L4tEH": { app: "pharmtherapy", planType: "lifetime" },
  "price_1UqGV1RpvhB9DoxSNEdPPQ5K": { app: "pharmtherapy", planType: "semester" }, // $29.99 (Dec 2026)
  "price_1UqGVYRpvhB9DoxSfPbanMij": { app: "pharmtherapy", planType: "lifetime" }, // $59.99 (Dec 2026)
  // PharmAction (Principles of Drug Action)
  "price_1UT5uhRpvhB9DoxSAmb0fJGr": { app: "pharmaction", planType: "semester" },
  "price_1UT5vPRpvhB9DoxS7590Eehi": { app: "pharmaction", planType: "lifetime" },
  "price_1UqGWeRpvhB9DoxS0nJKjgvO": { app: "pharmaction", planType: "semester" }, // $29.99 (Dec 2026)
  "price_1UqGWCRpvhB9DoxShwjFyz2s": { app: "pharmaction", planType: "lifetime" }, // $59.99 (Dec 2026)
  // PharmCrush (top300medications.com)
  "price_1UUvQGRpvhB9DoxSYlaYrZs9": { app: "pharmcrush", planType: "semester" },
  "price_1UUvQqRpvhB9DoxSxuBaTJmO": { app: "pharmcrush", planType: "lifetime" },
  "price_1UngGfRpvhB9DoxStoSbZW4a": { app: "pharmcrush", planType: "semester" },
  "price_1UngHPRpvhB9DoxSqi3VhD64": { app: "pharmcrush", planType: "annual" },
  "price_1UngJARpvhB9DoxSwu3AfCvj": { app: "pharmcrush", planType: "lifetime" },
  // PharmBiochem
  "price_1UaMe4RpvhB9DoxSmaZJfO1s": { app: "pharmbiochem", planType: "semester" },
  "price_1UaMfZRpvhB9DoxSxaA5J3x1": { app: "pharmbiochem", planType: "lifetime" },
  "price_1UqGQVRpvhB9DoxStQ1jYML1": { app: "pharmbiochem", planType: "semester" }, // $29.99 (Dec 2026)
  "price_1UqGPuRpvhB9DoxSeDB5sIbJ": { app: "pharmbiochem", planType: "lifetime" }, // $59.99 (Dec 2026)
  // PharmAction Advanced
  "price_1UaMgpRpvhB9DoxSBx6xaV2S": { app: "pharmactionadv", planType: "semester" },
  "price_1UaMiDRpvhB9DoxSnH1sGTmW": { app: "pharmactionadv", planType: "lifetime" },
  "price_1UqGPJRpvhB9DoxS6zFa00gM": { app: "pharmactionadv", planType: "semester" }, // $29.99 (Dec 2026)
  "price_1UqGOWRpvhB9DoxS2M9jZxaU": { app: "pharmactionadv", planType: "lifetime" }, // $59.99 (Dec 2026)
  // PharmLaw (pharmacy law / MPJE)
  "price_1UpV2PRpvhB9DoxSIyfrXiqN": { app: "pharmlaw", planType: "semester" },
  "price_1UpV2yRpvhB9DoxSH57kxfgL": { app: "pharmlaw", planType: "lifetime" },
  "price_1UqGMbRpvhB9DoxS5dXGXI3J": { app: "pharmlaw", planType: "semester" }, // $29.99 (Dec 2026)
  "price_1UqGM5RpvhB9DoxSwMSzrcrd": { app: "pharmlaw", planType: "lifetime" }, // $59.99 (Dec 2026)
  // PharmCompounding
  "price_1UqE8SRpvhB9DoxSpoTp3prG": { app: "pharmcompounding", planType: "semester" },
  "price_1UqE91RpvhB9DoxSltBK3mZh": { app: "pharmcompounding", planType: "lifetime" },
  "price_1UqGJHRpvhB9DoxSV8No83Ux": { app: "pharmcompounding", planType: "semester" }, // $29.99 (Dec 2026)
  "price_1UqGIRRpvhB9DoxSrkQi8ziE": { app: "pharmcompounding", planType: "lifetime" }, // $59.99 (Dec 2026)
  // PharmacyQBank sells per-bank passes, so each price also names its bank.
  // "all" is the all-access bundle. Terms are semester (6mo) and annual (12mo).
  "price_1UWLPtRpvhB9DoxSwr6sWIjl": { app: "pharmqbank", bank: "dosage", planType: "semester" },
  "price_1UWLRoRpvhB9DoxSD4Rv0Uax": { app: "pharmqbank", bank: "dosage", planType: "annual" },
  "price_1UWLTaRpvhB9DoxSrS1POCog": { app: "pharmqbank", bank: "calc", planType: "semester" },
  "price_1UWLUWRpvhB9DoxSA9ByiqFt": { app: "pharmqbank", bank: "calc", planType: "annual" },
  "price_1UWLVbRpvhB9DoxSqMckO6hK": { app: "pharmqbank", bank: "therapy", planType: "semester" },
  "price_1UWLWmRpvhB9DoxS318ns8e3": { app: "pharmqbank", bank: "therapy", planType: "annual" },
  "price_1UWLXeRpvhB9DoxSBet1nyVn": { app: "pharmqbank", bank: "action", planType: "semester" },
  "price_1UWLYtRpvhB9DoxST9SKSsrD": { app: "pharmqbank", bank: "action", planType: "annual" },
  "price_1UWLZzRpvhB9DoxSnNtq7WQ0": { app: "pharmqbank", bank: "pk", planType: "semester" },
  "price_1UWLb5RpvhB9DoxS8GdtuLV2": { app: "pharmqbank", bank: "pk", planType: "annual" },
  "price_1UWLcKRpvhB9DoxSR2YleSg6": { app: "pharmqbank", bank: "rx", planType: "semester" },
  "price_1UWLdNRpvhB9DoxSO03Gs2Tb": { app: "pharmqbank", bank: "rx", planType: "annual" },
  "price_1UWLeuRpvhB9DoxS12f7XRyM": { app: "pharmqbank", bank: "all", planType: "semester" },
  "price_1UWLfrRpvhB9DoxSmWmrrPc2": { app: "pharmqbank", bank: "all", planType: "annual" },
  "price_1UpXB8RpvhB9DoxS71NfF9f1": { app: "pharmqbank", bank: "biochem", planType: "semester" },
  "price_1UpXBjRpvhB9DoxSO69LG6vL": { app: "pharmqbank", bank: "biochem", planType: "annual" },
  "price_1UpXCGRpvhB9DoxSA8POXMZ6": { app: "pharmqbank", bank: "actionadv", planType: "semester" },
  "price_1UpXCkRpvhB9DoxSPooybePb": { app: "pharmqbank", bank: "actionadv", planType: "annual" },
  "price_1UpXDuRpvhB9DoxSblra7WRf": { app: "pharmqbank", bank: "law", planType: "semester" },
  "price_1UpXEORpvhB9DoxSLgDzBhUS": { app: "pharmqbank", bank: "law", planType: "annual" },
  "price_1UpXGyRpvhB9DoxSAn4oylg4": { app: "pharmqbank", bank: "all", planType: "semester" },
  "price_1UpXI2RpvhB9DoxS7z0W7yXR": { app: "pharmqbank", bank: "all", planType: "annual" },
  // PharmacyQBank prices from Dec 25, 2026
  "price_1Uqc21RpvhB9DoxSl2NHMjn0": { app: "pharmqbank", bank: "all", planType: "semester" }, // $79.99
  "price_1Uqc1ZRpvhB9DoxSlmEO5mvx": { app: "pharmqbank", bank: "all", planType: "annual" }, // $129.99
  "price_1UqcDDRpvhB9DoxSw7b0yazd": { app: "pharmqbank", bank: "actionadv", planType: "semester" }, // $19.99
  "price_1UqcE0RpvhB9DoxS8osZ3As9": { app: "pharmqbank", bank: "actionadv", planType: "annual" }, // $29.99
  "price_1Uqc3nRpvhB9DoxSwESoBq0w": { app: "pharmqbank", bank: "law", planType: "semester" }, // $19.99
  "price_1Uqc3LRpvhB9DoxSd1zr9e7o": { app: "pharmqbank", bank: "law", planType: "annual" }, // $29.99
  "price_1UqcAVRpvhB9DoxS0l896IH5": { app: "pharmqbank", bank: "calc", planType: "semester" }, // $19.99
  "price_1UqcA0RpvhB9DoxS5qDKDlyZ": { app: "pharmqbank", bank: "calc", planType: "annual" }, // $29.99
  "price_1Uqc4hRpvhB9DoxS6EySbHOi": { app: "pharmqbank", bank: "biochem", planType: "semester" }, // $19.99
  "price_1Uqc4ERpvhB9DoxSYIEspLEm": { app: "pharmqbank", bank: "biochem", planType: "annual" }, // $29.99
  "price_1UqcBZRpvhB9DoxSIypNVNHW": { app: "pharmqbank", bank: "dosage", planType: "semester" }, // $19.99
  "price_1UqcB8RpvhB9DoxS9Pl2MZmL": { app: "pharmqbank", bank: "dosage", planType: "annual" }, // $29.99
  "price_1Uqc7GRpvhB9DoxSTykyx286": { app: "pharmqbank", bank: "pk", planType: "semester" }, // $19.99
  "price_1Uqc6bRpvhB9DoxStWXDoDfc": { app: "pharmqbank", bank: "pk", planType: "annual" }, // $29.99
  "price_1Uqc9URpvhB9DoxSGhdOXS31": { app: "pharmqbank", bank: "therapy", planType: "semester" }, // $19.99
  "price_1Uqc8qRpvhB9DoxSs9UQ2wZV": { app: "pharmqbank", bank: "therapy", planType: "annual" }, // $29.99
  "price_1Uqc8NRpvhB9DoxS7qFlT5qT": { app: "pharmqbank", bank: "action", planType: "semester" }, // $19.99
  "price_1Uqc7qRpvhB9DoxSvF3ZFVJH": { app: "pharmqbank", bank: "action", planType: "annual" }, // $29.99
  "price_1Uqc61RpvhB9DoxSPWb0MyMp": { app: "pharmqbank", bank: "rx", planType: "semester" }, // $19.99
  "price_1Uqc5SRpvhB9DoxSNihYr7Im": { app: "pharmqbank", bank: "rx", planType: "annual" }, // $29.99
};

// Apps unlocked by the PharmDigit Bundle.
const BUNDLE_APPS = [
  "qbank", "pharmcalc", "pharmbiochem", "pharmaction", "pharmactionadv",
  "pharmpk", "pharmtherapy", "pharmcompounding", "pharmlaw", "pharmrx",
];

const APPS = {
  // No collection of its own: the webhook writes to each app in BUNDLE_APPS.
  bundle: {
    successUrl:
      "https://www.pharmdigit.com/?bundle=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmdigit.com/?bundle=cancelled",
  },
  yaokao: {
    collection: "yaokao_entitlements",
    betaField: "all",
    successUrl:
      "https://www.yaokao.org/?yk_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.yaokao.org/?yk_checkout=cancel",
  },
  qbank: {
    collection: "entitlements",
    successUrl:
      "https://www.pharmdigit.com/?payment=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmdigit.com/?payment=cancelled",
  },
  pharmcalc: {
    collection: "pharmcalc_entitlements",
    successUrl: "https://www.pharmdigit.com/pharmcalculation/#/plans/paid",
    cancelUrl: "https://www.pharmdigit.com/pharmcalculation/#/plans",
  },
  pharmpk: {
    collection: "pharmpk_entitlements",
    successUrl:
      "https://www.pharmdigit.com/pharmpk/?pk_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmdigit.com/pharmpk/?pk_checkout=cancel",
  },
  pharmrx: {
    collection: "pharmrx_entitlements",
    successUrl:
      "https://www.pharmdigit.com/pharmrx/?rx_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmdigit.com/pharmrx/?rx_checkout=cancel",
  },
  pharmtherapy: {
    collection: "pharmtherapy_entitlements",
    successUrl:
      "https://www.pharmdigit.com/pharmtherapy/?pt_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmdigit.com/pharmtherapy/?pt_checkout=cancel",
  },
  pharmaction: {
    collection: "pharmaction_entitlements",
    successUrl:
      "https://www.pharmdigit.com/pharmaction/?pt_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmdigit.com/pharmaction/?pt_checkout=cancel",
  },
  pharmcrush: {
    collection: "pharmcrush_entitlements",
    successUrl:
      "https://www.top300medications.com/?pc_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.top300medications.com/?pc_checkout=cancel",
  },
  pharmbiochem: {
    collection: "pharmbiochem_entitlements",
    successUrl:
      "https://www.pharmdigit.com/pharmbiochem/?pt_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmdigit.com/pharmbiochem/?pt_checkout=cancel",
  },
  pharmcompounding: {
    collection: "pharmcompounding_entitlements",
    successUrl:
      "https://www.pharmdigit.com/pharmcompounding/?pt_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmdigit.com/pharmcompounding/?pt_checkout=cancel",
  },
  pharmlaw: {
    collection: "pharmlaw_entitlements",
    successUrl:
      "https://www.pharmdigit.com/pharmlaw/?pt_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmdigit.com/pharmlaw/?pt_checkout=cancel",
  },
  pharmactionadv: {
    collection: "pharmactionadv_entitlements",
    successUrl:
      "https://www.pharmdigit.com/pharmaction-advanced/?pt_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmdigit.com/pharmaction-advanced/?pt_checkout=cancel",
  },
  pharmqbank: {
    collection: "pharmqbank_entitlements",
    successUrl:
      "https://www.pharmacyqbank.com/?qb_checkout=success&session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "https://www.pharmacyqbank.com/?qb_checkout=cancel",
  },
};

const ALLOWED_ORIGINS = [
  "https://www.yaokao.org",
  "https://yaokao.org",
  "https://www.pharmdigit.com",
  "https://pharmdigit.com",
  "https://www.top300medications.com",
  "https://top300medications.com",
  "https://www.pharmacyqbank.com",
  "https://pharmacyqbank.com",
];

// Pass lengths in months. Full-app passes are semester or lifetime; the
// Q-Bank also sells annual bank passes.
const PLAN_MONTHS = { semester: 6, annual: 12 };

function addCalendarMonths(date, months) {
  const result = new Date(date);
  const day = result.getDate();

  result.setDate(1);
  result.setMonth(result.getMonth() + months);

  const lastDay = new Date(
    result.getFullYear(),
    result.getMonth() + 1,
    0
  ).getDate();

  result.setDate(Math.min(day, lastDay));
  return result;
}

// Create a Stripe Checkout session for a logged-in Firebase user.
exports.createCheckoutSession = onRequest(
  {
    cors: ALLOWED_ORIGINS,
    secrets: [STRIPE_SECRET_KEY],
    maxInstances: 5,
  },
  async (req, res) => {
    if (req.method !== "POST") {
      return res.status(405).json({ error: "POST required." });
    }

    try {
      const authorization = req.get("Authorization") || "";
      const match = authorization.match(/^Bearer (.+)$/i);

      if (!match) {
        return res.status(401).json({
          error: "Please sign in before purchasing.",
        });
      }

      const decoded = await getAuth().verifyIdToken(match[1]);
      const priceId = req.body && req.body.priceId;
      const product = PRICES[priceId];

      if (!product) {
        return res.status(400).json({
          error: "Invalid product price.",
        });
      }

      // Do not sell the bundle to someone who already owns all 10 apps for life.
      if (product.app === "bundle") {
        const docs = await Promise.all(
          BUNDLE_APPS.map((a) =>
            db.collection(APPS[a].collection).doc(decoded.uid).get()
          )
        );
        if (docs.every((d) => d.exists && d.data().planType === "lifetime")) {
          return res.status(409).json({
            error: "You already have lifetime access to all 10 apps. No payment is needed.",
          });
        }
      }

      const stripe = new Stripe(STRIPE_SECRET_KEY.value());

      // Discount codes. A code typed on our site is checked here and applied for the
      // student; otherwise Stripe's page shows its own "Add promotion code" box.
      // yaokao.org has neither.
      const promoCode =
        typeof req.body.promoCode === "string"
          ? req.body.promoCode.trim().slice(0, 60)
          : "";
      let discount =
        product.app === "yaokao" ? {} : { allow_promotion_codes: true };

      if (promoCode && product.app !== "yaokao") {
        let found = null;
        try {
          found = await stripe.promotionCodes.list({
            code: promoCode,
            active: true,
            limit: 1,
          });
        } catch (error) {
          // Could not look the code up: the student can still type it on Stripe's page.
          console.error("Promotion code lookup failed:", error.message);
        }
        if (found && !found.data.length) {
          return res.status(400).json({
            error:
              "That discount code is not valid or has expired. Check it, or clear the box to continue without a code.",
          });
        }
        if (found) discount = { discounts: [{ promotion_code: found.data[0].id }] };
      }

      const createSession = (extra) => stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [{ price: priceId, quantity: 1 }],
        automatic_tax: { enabled: true },
        ...extra,
        client_reference_id: decoded.uid,
        metadata: {
          firebaseUID: decoded.uid,
          planType: product.planType,
          priceId,
          app: product.app,
          ...(product.bank ? { bank: product.bank } : {}),
        },
        success_url: APPS[product.app].successUrl,
        cancel_url: APPS[product.app].cancelUrl,
      });

      let session;
      try {
        session = await createSession(discount);
      } catch (error) {
        if (!discount.discounts || error.type !== "StripeInvalidRequestError") throw error;
        console.error("Promotion code refused:", error.message);
        return res.status(400).json({
          error:
            "That discount code cannot be used for this purchase. Clear the box to continue without a code.",
        });
      }

      return res.status(200).json({ url: session.url });
    } catch (error) {
      console.error("Checkout creation failed:", error.message);
      return res.status(500).json({
        error: "Unable to start checkout. Please try again.",
      });
    }
  }
);

// Grant access only after Stripe sends a verified payment webhook.
exports.stripeWebhook = onRequest(
  {
    secrets: [STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET],
    maxInstances: 5,
  },
  async (req, res) => {
    if (req.method !== "POST") {
      return res.status(405).send("POST required.");
    }

    const signature = req.get("stripe-signature");

    if (!signature) {
      return res.status(400).send("Missing Stripe signature.");
    }

    let event;

    try {
      const stripe = new Stripe(STRIPE_SECRET_KEY.value());

      event = stripe.webhooks.constructEvent(
        req.rawBody,
        signature,
        STRIPE_WEBHOOK_SECRET.value()
      );
    } catch (error) {
      console.error("Stripe signature verification failed.");
      return res.status(400).send("Invalid webhook signature.");
    }

    try {
      if (
        event.type !== "checkout.session.completed" &&
        event.type !== "checkout.session.async_payment_succeeded"
      ) {
        return res.status(200).send("Event received.");
      }

      const session = event.data.object;

      // A 100% off code finishes checkout with "no_payment_required".
      if (
        session.payment_status !== "paid" &&
        session.payment_status !== "no_payment_required"
      ) {
        return res.status(200).send("Payment not completed.");
      }

      const uid = session.metadata && session.metadata.firebaseUID;
      const priceId = session.metadata && session.metadata.priceId;
      const product = PRICES[priceId];

      // Checkouts this server did not create (no known price) are acknowledged and
      // ignored. Answering 400 would make Stripe retry them for days.
      if (!product) {
        return res.status(200).send("Ignored: not a PharmDigit price.");
      }

      const planType = product.planType;

      if (!uid || !planType || session.metadata.planType !== planType) {
        return res.status(400).send("Invalid purchase metadata.");
      }

      const eventRef = db.collection("stripeWebhookEvents").doc(event.id);

      // PharmDigit Bundle: unlock every app in one transaction. Lifetime passes
      // are left alone, and a semester bundle adds 6 months to any time left.
      if (product.app === "bundle") {
        await db.runTransaction(async (transaction) => {
          const eventDoc = await transaction.get(eventRef);
          if (eventDoc.exists) return;

          // Read everything before writing anything (transaction rule).
          const refs = BUNDLE_APPS.map((a) =>
            db.collection(APPS[a].collection).doc(uid)
          );
          const docs = [];
          for (const ref of refs) docs.push(await transaction.get(ref));

          const now = new Date();
          docs.forEach((doc, i) => {
            const existing = doc.exists ? doc.data() : {};
            if (existing.planType === "lifetime") return;

            let expiresAt = null;
            if (planType !== "lifetime") {
              const current =
                existing.expiresAt && typeof existing.expiresAt.toDate === "function"
                  ? existing.expiresAt.toDate()
                  : null;
              expiresAt = Timestamp.fromDate(
                addCalendarMonths(current && current > now ? current : now, 6)
              );
            }
            transaction.set(
              refs[i],
              { planType, expiresAt, updatedAt: FieldValue.serverTimestamp() },
              { merge: true }
            );
          });

          transaction.set(eventRef, {
            processedAt: FieldValue.serverTimestamp(),
          });
        });
        return res.status(200).send("Payment processed.");
      }

      // The price (not client data) decides which app is unlocked.
      const entitlementRef = db
        .collection(APPS[product.app].collection)
        .doc(uid);

      await db.runTransaction(async (transaction) => {
        const eventDoc = await transaction.get(eventRef);

        if (eventDoc.exists) {
          return;
        }

        const entitlementDoc = await transaction.get(entitlementRef);
        const existing = entitlementDoc.exists
          ? entitlementDoc.data()
          : {};

        // Per-bank products (PharmacyQBank) keep one document per user with a
        // nested field per bank, so they never touch the top-level planType
        // the full-app passes use:
        //   pharmqbank_entitlements/{uid} -> { <bank>: { planType, expiresAt, updatedAt } }
        if (product.bank) {
          const now = new Date();
          const prev = existing[product.bank] || {};
          const prevExpiry =
            prev.expiresAt && typeof prev.expiresAt.toDate === "function"
              ? prev.expiresAt.toDate()
              : null;

          // Renewing early extends the pass instead of shortening it.
          const baseDate = prevExpiry && prevExpiry > now ? prevExpiry : now;
          const expiresAt = addCalendarMonths(
            baseDate,
            PLAN_MONTHS[planType] || 6
          );

          transaction.set(
            entitlementRef,
            {
              [product.bank]: {
                planType,
                expiresAt: Timestamp.fromDate(expiresAt),
                updatedAt: FieldValue.serverTimestamp(),
              },
            },
            { merge: true }
          );

          transaction.set(eventRef, {
            processedAt: FieldValue.serverTimestamp(),
          });
          return;
        }

        // Never downgrade lifetime access.
        if (existing.planType !== "lifetime") {
          if (planType === "lifetime") {
            transaction.set(
              entitlementRef,
              {
                planType: "lifetime",
                expiresAt: null,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          } else {
            const now = new Date();
            const currentExpiry =
              existing.expiresAt &&
              typeof existing.expiresAt.toDate === "function"
                ? existing.expiresAt.toDate()
                : null;

            const baseDate =
              currentExpiry && currentExpiry > now
                ? currentExpiry
                : now;

            const expiresAt = addCalendarMonths(baseDate, product.app === "pharmcrush" && planType === "annual" ? 12 : 6);

            transaction.set(
              entitlementRef,
              {
                planType: product.app === "pharmcrush" && planType === "annual" ? "annual" : "semester",
                expiresAt: Timestamp.fromDate(expiresAt),
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true }
            );
          }
        }

        transaction.set(eventRef, {
          processedAt: FieldValue.serverTimestamp(),
        });
      });

      return res.status(200).send("Payment processed.");
    } catch (error) {
      console.error("Webhook processing failed:", error.message);
      return res.status(500).send("Webhook processing failed.");
    }
  }
);

// ---------------------------------------------------------------------------
// Beta codes
// Firestore: beta_codes/{CODE}
//   active: true|false              switch a code on or off
//   appIds: ["qbank","pharmCalculation","PharmPK","PharmTherapy","PharmRx"]   apps it unlocks
//   durationDays: 60                 length of beta access from the day it is redeemed
//   redeemedCount: 0                 updated by this function
//   maxRedemptions: 50  (optional)   total accounts that may redeem it
//   redeemBy: <timestamp> (optional) last moment the code can be redeemed
// Each account can redeem a code once: beta_codes/{CODE}/redemptions/{uid}.
// Grants { planType: "beta", expiresAt } in each app's entitlement collection,
// except where the account already has an active paid pass (left unchanged).
// ---------------------------------------------------------------------------
const APP_ALIASES = {
  yaokao: "yaokao",
  qbank: "qbank", pharmdosage: "qbank", dosage: "qbank",
  pharmcalculation: "pharmcalc", pharmcalc: "pharmcalc",
  pharmpk: "pharmpk",
  pharmrx: "pharmrx",
  pharmtherapy: "pharmtherapy", pharmacotherapy: "pharmtherapy",
  pharmaction: "pharmaction", drugaction: "pharmaction",
  principlesofdrugaction: "pharmaction", pda: "pharmaction",
  pharmbiochem: "pharmbiochem", biochem: "pharmbiochem",
  biochemistry: "pharmbiochem",
  pharmactionadvanced: "pharmactionadv", pharmactionadv: "pharmactionadv",
  actionadvanced: "pharmactionadv", advanced: "pharmactionadv",
  pharmcompounding: "pharmcompounding", compounding: "pharmcompounding",
  pharmlaw: "pharmlaw", law: "pharmlaw", mpje: "pharmlaw",
};

class BetaError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function toDate(v) {
  return v && typeof v.toDate === "function" ? v.toDate() : null;
}

exports.redeemBetaCode = onRequest(
  {
    cors: ALLOWED_ORIGINS,
    maxInstances: 5,
  },
  async (req, res) => {
    if (req.method !== "POST") {
      return res.status(405).json({ error: "POST required." });
    }

    try {
      const authorization = req.get("Authorization") || "";
      const match = authorization.match(/^Bearer (.+)$/i);
      if (!match) {
        return res.status(401).json({ error: "Please sign in to redeem a beta code." });
      }
      const decoded = await getAuth().verifyIdToken(match[1]);
      const uid = decoded.uid;

      const code = String((req.body && req.body.code) || "")
        .trim()
        .toUpperCase();
      if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
        return res.status(400).json({ error: "Enter a valid beta code." });
      }

      const codeRef = db.collection("beta_codes").doc(code);
      const redemptionRef = codeRef.collection("redemptions").doc(uid);

      const result = await db.runTransaction(async (tx) => {
        const codeDoc = await tx.get(codeRef);
        if (!codeDoc.exists || codeDoc.data().active !== true) {
          throw new BetaError(404, "This beta code is not valid.");
        }
        const c = codeDoc.data();
        const now = new Date();

        // yaokao.org names itself, so a code that does not include it is refused
        // without being used up, and an account that redeemed the code before it
        // opened every subject can claim them, until its original end date.
        const site = req.body && req.body.app === "yaokao" ? "yaokao" : null;
        const already = await tx.get(redemptionRef);
        const firstExpiry = already.exists ? toDate(already.data().expiresAt) : null;
        const again = Boolean(site && firstExpiry && firstExpiry > now);

        const redeemBy = toDate(c.redeemBy);
        if (!again && redeemBy && redeemBy < now) {
          throw new BetaError(410, "This beta code has expired.");
        }
        const used = Number(c.redeemedCount) || 0;
        if (!again && typeof c.maxRedemptions === "number" && used >= c.maxRedemptions) {
          throw new BetaError(410, "This beta code has reached its limit.");
        }

        const usedError = () => {
          const prev = firstExpiry;
          return new BetaError(
            409,
            "You have already redeemed this code" +
              (prev ? ". Your beta access runs until " + prev.toISOString().slice(0, 10) + "." : ".")
          );
        };
        if (already.exists && !again) throw usedError();

        let apps = Array.from(
          new Set(
            (Array.isArray(c.appIds) ? c.appIds : [])
              .map((a) => APP_ALIASES[String(a).toLowerCase().replace(/[^a-z]/g, "")])
              .filter(Boolean)
          )
        );
        if (!apps.length) {
          throw new BetaError(500, "This beta code is not set up correctly. Please contact support@pharmdigit.com.");
        }

        if (site && !apps.includes(site)) {
          throw new BetaError(422, "This code does not include this site.");
        }
        if (again) apps = [site];

        const days = Math.min(Math.max(Number(c.durationDays) || 60, 1), 366);
        const expiresAt = again
          ? firstExpiry
          : new Date(now.getTime() + days * 86400000);

        // Read every entitlement before writing anything (transaction rule).
        const refs = apps.map((a) => db.collection(APPS[a].collection).doc(uid));
        const docs = [];
        for (const r of refs) docs.push(await tx.get(r));

        const granted = [];
        const kept = [];
        docs.forEach((d, i) => {
          const e = d.exists ? d.data() : {};
          const exp = toDate(e.expiresAt);
          const paidActive =
            e.planType === "lifetime" ||
            (e.planType === "semester" && exp && exp > now);
          const longerBeta = e.planType === "beta" && exp && exp >= expiresAt;
          if (paidActive || longerBeta) {
            kept.push(apps[i]);
            return;
          }
          tx.set(
            refs[i],
            {
              planType: "beta",
              expiresAt: Timestamp.fromDate(expiresAt),
              betaCode: code,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
          granted.push(apps[i]);
        });

        if (again) {
          if (!granted.length) throw usedError();
          tx.update(redemptionRef, {
            granted: Array.from(new Set([...(already.data().granted || []), ...granted])),
          });
          return { expiresAt: expiresAt.getTime(), days, granted, kept };
        }

        tx.set(redemptionRef, {
          uid,
          email: decoded.email || null,
          redeemedAt: FieldValue.serverTimestamp(),
          expiresAt: Timestamp.fromDate(expiresAt),
          granted,
          kept,
        });
        tx.update(codeRef, {
          redeemedCount: FieldValue.increment(1),
          lastRedeemedAt: FieldValue.serverTimestamp(),
        });

        return { expiresAt: expiresAt.getTime(), days, granted, kept };
      });

      return res.status(200).json({ ok: true, ...result });
    } catch (error) {
      if (error instanceof BetaError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error("Beta code redemption failed:", error.message);
      return res.status(500).json({ error: "Unable to redeem the code right now. Please try again." });
    }
  }
);
// rebuilt 2026-10-23 for Node.js security patch
// new Stripe keys 2026-10-23
// fixed Stripe secrets 2026-10-23
// rk key fix 2026-10-23
// rk fix 2
// rk fix 2

// 药考题铺: paid question bank (yaokao.js + yaokao-bank.json)
exports.yaokaoBank = require("./yaokao")({
  onRequest,
  getAuth,
  db,
  cors: ALLOWED_ORIGINS,
});
