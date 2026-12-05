import { ADVANCE_PROVIDERS, ADVANCE_PROVIDER_META } from "../payments/advance-providers";

export type SettingType = "boolean" | "number" | "string" | "json";

export interface SettingDefinition {
  key: string;
  type: SettingType;
  default: unknown;
  group:
    | "payments"
    | "orders"
    | "wallet"
    | "payouts"
    | "support"
    | "platform"
    | "security"
    | "home"
    | "delivery"
    | "courier";
  labelEn: string;
  labelBn: string;
  helpEn?: string;
  helpBn?: string;
  isPublic?: boolean;
  isSensitive?: boolean;
  wired?: boolean;
}

export const SETTINGS_REGISTRY: SettingDefinition[] = [
  { key: "payment.cod.enabled", type: "boolean", default: true, group: "payments", labelEn: "Cash on delivery enabled", labelBn: "ক্যাশ অন ডেলিভারি চালু", isPublic: true, wired: true },
  { key: "payment.advance.enabled", type: "boolean", default: false, group: "payments", labelEn: "Advance payment enabled", labelBn: "অ্যাডভান্স পেমেন্ট চালু", isPublic: true, wired: true },
  { key: "payment.bkash.enabled", type: "boolean", default: false, group: "payments", labelEn: "bKash enabled", labelBn: "বিকাশ চালু", isPublic: true, wired: true },
  { key: "payment.bkash.number", type: "string", default: "", group: "payments", labelEn: "bKash receiving number", labelBn: "বিকাশ নম্বর", isSensitive: true, wired: true },
  { key: "payment.nagad.enabled", type: "boolean", default: false, group: "payments", labelEn: "Nagad enabled", labelBn: "নগদ চালু", isPublic: true, wired: true },
  { key: "payment.nagad.number", type: "string", default: "", group: "payments", labelEn: "Nagad receiving number", labelBn: "নগদ নম্বর", isSensitive: true, wired: true },
  { key: "payment.rocket.enabled", type: "boolean", default: false, group: "payments", labelEn: "Rocket enabled", labelBn: "রকেট চালু", isPublic: true, wired: true },
  { key: "payment.rocket.number", type: "string", default: "", group: "payments", labelEn: "Rocket receiving number", labelBn: "রকেট রিসিভিং নম্বর", isSensitive: true, wired: true },
  { key: "payment.upay.enabled", type: "boolean", default: false, group: "payments", labelEn: "Upay enabled", labelBn: "উপায় চালু", isPublic: true, wired: true },
  { key: "payment.upay.number", type: "string", default: "", group: "payments", labelEn: "Upay receiving number", labelBn: "উপায় রিসিভিং নম্বর", isSensitive: true, wired: true },
  { key: "payment.instructions", type: "string", default: "Send the exact order total to the number shown and submit the transaction ID.", group: "payments", labelEn: "Payment instructions", labelBn: "পেমেন্ট নির্দেশনা", isPublic: true, wired: true },
  { key: "payment.warningText", type: "string", default: "Send from your own number and keep the receipt until the order is verified.", group: "payments", labelEn: "Payment warning", labelBn: "পেমেন্ট সতর্কতা", isPublic: true, wired: true },
  { key: "payment.accountNote", type: "string", default: "Personal", group: "payments", labelEn: "Account type note", labelBn: "অ্যাকাউন্টের ধরন", wired: true },
  { key: "payment.expiryHours", type: "number", default: 12, group: "payments", labelEn: "Unpaid advance expiry (hours)", labelBn: "অপরিশোধিত মেয়াদ (ঘণ্টা)", wired: true },
  { key: "payment.slaHours", type: "number", default: 24, group: "payments", labelEn: "Pending verification SLA (hours)", labelBn: "যাচাইয়ের SLA (ঘণ্টা)", wired: true },
  { key: "payment.lateGraceHours", type: "number", default: 48, group: "payments", labelEn: "Late payment grace (hours)", labelBn: "দেরি পেমেন্ট গ্রেস (ঘণ্টা)", wired: true },
  { key: "payment.verificationText", type: "string", default: "Verification usually takes a few hours.", group: "payments", labelEn: "Verification time text", labelBn: "যাচাইয়ের সময়" , isPublic: true, wired: true },
  { key: "order.codMaxAmount", type: "number", default: 0, group: "orders", labelEn: "COD maximum amount (0 = no limit)", labelBn: "COD সর্বোচ্চ (০ = সীমা নেই)", isPublic: true, wired: true },
  { key: "return.windowHours", type: "number", default: 48, group: "orders", labelEn: "Return/objection window (hours)", labelBn: "ফেরতের সময় (ঘণ্টা)", isPublic: true, wired: true },
  { key: "return.earlyRelease", type: "boolean", default: true, group: "orders", labelEn: "Allow early release confirmation", labelBn: "আগে রিলিজ নিশ্চিতকরণ" , isPublic: true, wired: true },
  { key: "return.photoRequired", type: "boolean", default: true, group: "orders", labelEn: "Photo required for disputes", labelBn: "বিরোধে ছবি আবশ্যক" , isPublic: true, wired: true },
  { key: "return.maxEvidencePhotos", type: "number", default: 5, group: "orders", labelEn: "Maximum dispute photos", labelBn: "বিরোধে সর্বোচ্চ ছবি" , wired: true },
  { key: "order.deliveryProofRequired", type: "boolean", default: false, group: "orders", labelEn: "Require delivery proof photo", labelBn: "???????? ???????? ??? ???????????", helpEn: "When on, a seller must attach 1-3 photos before marking an order DELIVERED.", helpBn: "???? ????? ?????? DELIVERED ???? ??? ?????????? 1-3?? ??? ??????? ???? ????", wired: true },
  { key: "return.disputeSellerHours", type: "number", default: 48, group: "orders", labelEn: "Seller dispute response window (hours)", labelBn: "বিক্রেতার জবাবের সময় (ঘণ্টা)" , wired: true },
  { key: "commission.default", type: "number", default: 10, group: "wallet", labelEn: "Default commission (%)", labelBn: "ডিফল্ট কমিশন (%)" , isSensitive: true },
  { key: "wallet.deliveryChargeRecipient", type: "string", default: "seller", group: "wallet", labelEn: "Delivery charge recipient", labelBn: "ডেলিভারি চার্জ প্রাপক", isSensitive: true },
  { key: "wallet.codDuesLimit", type: "number", default: 1000, group: "wallet", labelEn: "COD dues limit", labelBn: "COD বকেয়া সীমা", isSensitive: true, wired: true },
  { key: "dues.hideProductsAtLimit", type: "boolean", default: true, group: "wallet", labelEn: "Hide shop products when COD dues reach the limit", labelBn: "COD বাকি সীমায় পৌঁছালে দোকানের পণ্য লুকান", helpEn: "Hides the shop and its products from the storefront until dues are cleared or an admin grants a grace window.", helpBn: "বাকি পরিশোধ বা অ্যাডমিন গ্রেস না দেওয়া পর্যন্ত স্টোরফ্রন্ট থেকে দোকান ও পণ্য লুকানো থাকে।", wired: true },
  { key: "dues.warnAtPercent", type: "number", default: 80, group: "wallet", labelEn: "Warn at (% of COD dues limit)", labelBn: "সতর্কতা (COD বাকি সীমার %)", helpEn: "Sends a warning notification when dues reach this share of the limit. 1-100.", helpBn: "বাকি সীমার এই অংশে পৌঁছালে সতর্কতা পাঠানো হয়। ১-১০০।", wired: true },
  { key: "wallet.codCommissionDeduct", type: "boolean", default: true, group: "wallet", labelEn: "Deduct COD commission from available", labelBn: "COD কমিশন কাটা হবে", isSensitive: true, wired: true },
  { key: "payout.minimumAmount", type: "number", default: 500, group: "payouts", labelEn: "Minimum withdrawal", labelBn: "সর্বনিম্ন উত্তোলন", isSensitive: true, wired: true },
  { key: "payout.methods", type: "json", default: ["BKASH", "NAGAD", "ROCKET", "UPAY"], group: "payouts", labelEn: "Allowed payout methods", labelBn: "পেআউট পদ্ধতি", isSensitive: true, wired: true },
  { key: "payout.cooldownHours", type: "number", default: 24, group: "payouts", labelEn: "Payout profile cooldown (hours)", labelBn: "প্রোফাইল কুলডাউন (ঘণ্টা)", isSensitive: true, wired: true },
  { key: "payout.maxPendingRequests", type: "number", default: 3, group: "payouts", labelEn: "Maximum pending withdrawals", labelBn: "সর্বোচ্চ অপেক্ষমাণ উইথড্র", isSensitive: true, wired: true },
  { key: "withdrawal.payWithinHours", type: "number", default: 48, group: "payouts", labelEn: "Pay withdrawals within (hours)", labelBn: "উত্তোলন পরিশোধের সময় (ঘণ্টা)", helpEn: "Sets the due time shown to admins and sellers. 1-168 hours.", helpBn: "অ্যাডমিন ও সেলারকে দেখানো ডিউ সময় নির্ধারণ করে। ১-১৬৮ ঘণ্টা।", wired: true },
  { key: "payout.dueSoonHours", type: "number", default: 12, group: "payouts", labelEn: "Due-soon warning (hours before)", labelBn: "ডিউ সতর্কতা (ঘণ্টা আগে)", helpEn: "Highlight and remind when a pending withdrawal is this close to its due time.", helpBn: "পেন্ডিং উত্তোলন ডিউ সময়ের এত কাছে এলে হাইলাইট ও রিমাইন্ডার।", wired: true },
  { key: "payout.processingText", type: "string", default: "Payouts are processed within 2 business days.", group: "payouts", labelEn: "Payout processing text", labelBn: "পেআউট প্রসেসিং বার্তা", isPublic: true },
  { key: "checkout.maxQtyPerItem", type: "number", default: 20, group: "orders", labelEn: "Max quantity per item", labelBn: "Max quantity per item", wired: true },
  { key: "order.sellerConfirmTimeoutHours", type: "number", default: 48, group: "orders", labelEn: "Seller confirm timeout (hours)", labelBn: "Seller confirm timeout (hours)", wired: true },
  { key: "review.windowDays", type: "number", default: 14, group: "orders", labelEn: "Review window (days)", labelBn: "Review window (days)", wired: true },
  { key: "product.autoApprove", type: "boolean", default: true, group: "orders", labelEn: "Auto-approve products", labelBn: "Auto-approve products", wired: true },
  { key: "payout.holdHours", type: "number", default: 48, group: "payouts", labelEn: "Payout hold (hours, retired)", labelBn: "????? ????? (?????, ?????)", helpEn: "Deprecated alias of return.windowHours. Edit the single hold in Settings ? Orders.", helpBn: "return.windowHours-?? ????? ?????? ??? ??????? Settings ? Orders-? ???????? ?????", wired: false },
  { key: "codRisk.watchAfter", type: "number", default: 2, group: "orders", labelEn: "COD risk watch after failures", labelBn: "COD risk watch after failures", wired: true },
  { key: "codRisk.blockAfter", type: "number", default: 4, group: "orders", labelEn: "COD risk block after failures", labelBn: "COD risk block after failures", wired: true },
  { key: "codRisk.windowDays", type: "number", default: 90, group: "orders", labelEn: "COD risk window (days)", labelBn: "COD risk window (days)", wired: true },
  { key: "codRisk.restrictCap", type: "number", default: 2000, group: "orders", labelEn: "COD restricted cap", labelBn: "COD restricted cap", wired: true },
  { key: "stuck.confirmedHours", type: "number", default: 48, group: "orders", labelEn: "Stuck CONFIRMED hours", labelBn: "Stuck CONFIRMED hours", wired: true },
  { key: "stuck.packedHours", type: "number", default: 48, group: "orders", labelEn: "Stuck PACKED hours", labelBn: "Stuck PACKED hours", wired: true },
  { key: "stuck.shippedGraceDays", type: "number", default: 2, group: "orders", labelEn: "Stuck SHIPPED grace days", labelBn: "Stuck SHIPPED grace days", wired: true },
  { key: "stuck.reminderHours", type: "number", default: 24, group: "orders", labelEn: "Stuck reminder hours", labelBn: "Stuck reminder hours", wired: true },
  { key: "stuck.maxReminders", type: "number", default: 3, group: "orders", labelEn: "Stuck max reminders", labelBn: "Stuck max reminders", wired: true },
  { key: "upload.orphanGraceDays", type: "number", default: 7, group: "platform", labelEn: "Orphan upload grace (days)", labelBn: "অনাথ আপলোড গ্রেস (দিন)", helpEn: "Pending uploads older than this are checked for references before deletion. Minimum 1 day.", helpBn: "এই সময়ের বেশি পুরোনো pending upload মুছে ফেলার আগে reference যাচাই করা হয়। সর্বনিম্ন ১ দিন।", wired: true },
  { key: "support.whatsapp", type: "string", default: "", group: "support", labelEn: "WhatsApp number", labelBn: "হোয়াটসঅ্যাপ নম্বর", isPublic: true },
  { key: "support.phone", type: "string", default: "", group: "support", labelEn: "Support phone", labelBn: "সাপোর্ট ফোন", isPublic: true },
  { key: "support.email", type: "string", default: "", group: "support", labelEn: "Support email", labelBn: "সাপোর্ট ইমেইল", isPublic: true },
  { key: "security.access.ttlMinutes", type: "number", default: 15, group: "security", labelEn: "Access token lifetime (minutes)", labelBn: "অ্যাক্সেস টোকেনের আয়ুষ্কাল (মিনিট)", helpEn: "The short-lived JWT is renewed automatically. This does not log users out; it only sets how often a refresh happens.", helpBn: "স্বল্পস্থায়ী JWT স্বয়ংক্রিয়ভাবে নবায়ন হয়। এটি কাউকে লগআউট করে না; শুধু কত ঘন ঘন রিফ্রেশ হবে তা ঠিক করে।", wired: true },
  { key: "security.refresh.customer.days", type: "number", default: 30, group: "security", labelEn: "Customer session lifetime (days, sliding)", labelBn: "ক্রেতার সেশনের আয়ুষ্কাল (দিন, স্লাইডিং)", helpEn: "A session extends while it is used, up to the maximum below. This is also the cookie lifetime.", helpBn: "ব্যবহারের সাথে সেশন বাড়ে, নিচের সর্বোচ্চ সীমা পর্যন্ত। কুকির আয়ুষ্কালও এটিই।", wired: true },
  { key: "security.refresh.customer.maxDays", type: "number", default: 90, group: "security", labelEn: "Customer maximum session lifetime (days, absolute)", labelBn: "ক্রেতার সর্বোচ্চ সেশন আয়ুষ্কাল (দিন, চূড়ান্ত)", helpEn: "Hard cap from sign-in; refreshing cannot extend the session past this.", helpBn: "লগইনের পর থেকে চূড়ান্ত সীমা; রিফ্রেশ করেও এর বেশি বাড়ানো যায় না।", wired: true },
  { key: "security.refresh.seller.days", type: "number", default: 14, group: "security", labelEn: "Seller session lifetime (days, sliding)", labelBn: "বিক্রেতার সেশনের আয়ুষ্কাল (দিন, স্লাইডিং)", helpEn: "A session extends while it is used, up to the maximum below.", helpBn: "ব্যবহারের সাথে সেশন বাড়ে, নিচের সর্বোচ্চ সীমা পর্যন্ত।", wired: true },
  { key: "security.refresh.seller.maxDays", type: "number", default: 60, group: "security", labelEn: "Seller maximum session lifetime (days, absolute)", labelBn: "বিক্রেতার সর্বোচ্চ সেশন আয়ুষ্কাল (দিন, চূড়ান্ত)", helpEn: "Hard cap from sign-in; refreshing cannot extend the session past this.", helpBn: "লগইনের পর থেকে চূড়ান্ত সীমা; রিফ্রেশ করেও এর বেশি বাড়ানো যায় না।", wired: true },
  { key: "security.refresh.admin.days", type: "number", default: 7, group: "security", labelEn: "Admin session lifetime (days, sliding)", labelBn: "অ্যাডমিন সেশনের আয়ুষ্কাল (দিন, স্লাইডিং)", helpEn: "A session extends while it is used, up to the maximum below.", helpBn: "ব্যবহারের সাথে সেশন বাড়ে, নিচের সর্বোচ্চ সীমা পর্যন্ত।", wired: true },
  { key: "security.refresh.admin.maxDays", type: "number", default: 30, group: "security", labelEn: "Admin maximum session lifetime (days, absolute)", labelBn: "অ্যাডমিন সর্বোচ্চ সেশন আয়ুষ্কাল (দিন, চূড়ান্ত)", helpEn: "Hard cap from sign-in; refreshing cannot extend the session past this.", helpBn: "লগইনের পর থেকে চূড়ান্ত সীমা; রিফ্রেশ করেও এর বেশি বাড়ানো যায় না।", wired: true },
  { key: "security.refresh.graceSeconds", type: "number", default: 30, group: "security", labelEn: "Refresh reuse grace window (seconds)", labelBn: "রিফ্রেশ পুনর্ব্যবহারের গ্রেস উইন্ডো (সেকেন্ড)", helpEn: "Parallel refreshes inside this window are treated as benign, not as token reuse.", helpBn: "এই সময়ের মধ্যে সমান্তরাল রিফ্রেশকে টোকেন পুনর্ব্যবহার ধরা হয় না।", wired: true },
  { key: "home.hero.headline", type: "json", default: { bn: "আপনার ঘর সবুজে ভরে তুলুন", en: "Fill your home with green" }, group: "home", labelEn: "Hero headline", labelBn: "হিরো শিরোনাম", helpEn: "Shown in the home hero. Keep it short; customers scan it in about five seconds.", helpBn: "হোম হিরোতে দেখানো হয়। সংক্ষিপ্ত রাখুন; ক্রেতারা প্রায় পাঁচ সেকেন্ডে এটি দেখে নেন।", isPublic: true, wired: true },
  { key: "home.hero.subheadline", type: "json", default: { bn: "সারা বাংলাদেশে যাচাইকৃত নার্সারির গাছ - ক্যাশ অন ডেলিভারি, নিরাপদ প্যাকেজিং।", en: "Plants from verified nurseries across Bangladesh - cash on delivery, plant-safe packaging." }, group: "home", labelEn: "Hero subheadline", labelBn: "হিরো উপ-শিরোনাম", helpEn: "One line of context under the headline.", helpBn: "শিরোনামের নিচে এক লাইনের পরিচিতি।", isPublic: true, wired: true },
  { key: "home.hero.chips", type: "json", default: [
    { labelBn: "ইন্ডোর", labelEn: "Indoor", href: "/products?isIndoor=true" },
    { labelBn: "কম আলো", labelEn: "Low light", href: "/products?light=LOW_LIGHT" },
    { labelBn: "পোষা প্রাণীর জন্য নিরাপদ", labelEn: "Pet-safe", href: "/products?isPetSafe=true" },
    { labelBn: "৳500-এর নিচে", labelEn: "Under ৳500", href: "/products?maxPrice=500" },
    { labelBn: "বীজ", labelEn: "Seeds", href: "/products?category=seeds" },
    { labelBn: "টব ও প্ল্যান্টার", labelEn: "Pots", href: "/products?category=pots-planters" },
    { labelBn: "গার্ডেনিং টুলস", labelEn: "Tools", href: "/products?category=gardening-tools" },
  ], group: "home", labelEn: "Popular search chips", labelBn: "জনপ্রিয় সার্চ চিপ", helpEn: "Deprecated: the marketplace chip row was removed from the hero. Kept for settings history only.", helpBn: "অপ্রচলিত: মার্কেটপ্লেস চিপ সারি হিরো থেকে সরানো হয়েছে। শুধু সেটিংস ইতিহাসের জন্য রাখা হয়েছে।", isPublic: false, wired: false },
  { key: "home.hero.image", type: "json", default: { url: "", mobileUrl: "", altBn: "", altEn: "", focalX: 50, focalY: 50 }, group: "home", labelEn: "Hero image", labelBn: "হিরো ছবি", helpEn: "Optional. When set, this image replaces the plant scene on the right (static, no WebGL).", helpBn: "ঐচ্ছিক। দিলে ডান পাশের উদ্ভিদ দৃশ্যের বদলে এই ছবি দেখানো হবে (স্থির, WebGL ছাড়া)।", isPublic: true, wired: true },
  { key: "home.highlights.enabled", type: "boolean", default: true, group: "home", labelEn: "Highlights section on home", labelBn: "হোমে হাইলাইট সেকশন", helpEn: "When off, the Highlights section, its heading and its spacing do not appear on the home page.", helpBn: "বন্ধ থাকলে হোম পেজে হাইলাইট সেকশন, শিরোনাম ও ফাঁকা জায়গা কিছুই দেখাবে না।", isPublic: true, wired: true },
  { key: "home.highlights.autoplay", type: "boolean", default: false, group: "home", labelEn: "Highlights autoplay", labelBn: "হাইলাইট অটোপ্লে", helpEn: "Off by default. When on, it runs only on tablet/desktop, pauses on hover, focus and touch, and never ignores reduced motion.", helpBn: "ডিফল্ট বন্ধ। চালু থাকলে শুধু ট্যাবলেট/ডেস্কটপে চলবে, হোভার/ফোকাস/টাচে থামবে এবং reduced motion উপেক্ষা করবে না।", isPublic: true, wired: true },
  { key: "home.highlights.intervalSeconds", type: "number", default: 6, group: "home", labelEn: "Highlights interval (seconds)", labelBn: "হাইলাইট বিরতি (সেকেন্ড)", helpEn: "4-12 seconds. Autoplay is ignored when the customer prefers reduced motion.", helpBn: "৪-১২ সেকেন্ড। ক্রেতা reduced motion পছন্দ করলে অটোপ্লে চলবে না।", isPublic: true, wired: true },
  { key: "home.highlights.maxSlides", type: "number", default: 6, group: "home", labelEn: "Maximum active highlights", labelBn: "সর্বোচ্চ সক্রিয় হাইলাইট", helpEn: "1-10. Extra active slides stay in the admin list but are not sent to the home page.", helpBn: "১-১০। অতিরিক্ত সক্রিয় স্লাইড অ্যাডমিন তালিকায় থাকবে কিন্তু হোম পেজে যাবে না।", wired: true },
  { key: "home.highlights.title", type: "json", default: { bn: "হাইলাইট", en: "Highlights" }, group: "home", labelEn: "Highlights section title", labelBn: "হাইলাইট সেকশনের শিরোনাম", helpEn: "Leave both languages empty to hide the section heading.", helpBn: "শিরোনাম লুকাতে দুই ভাষাই খালি রাখুন।", isPublic: true, wired: true },
  { key: "delivery.quote.live.enabled", type: "boolean", default: false, group: "delivery", labelEn: "Allow live Steadfast quotes", labelBn: "লাইভ স্টেডফাস্ট কোটেশন চালু", helpEn: "OFF by default. The public Steadfast quote endpoint is not an official API; keep this off until permission is confirmed. Overrides and the fallback still work.", helpBn: "ডিফল্ট বন্ধ। স্টেডফাস্টের পাবলিক কোটেশন এন্ডপয়েন্ট অফিসিয়াল API নয়; অনুমতি নিশ্চিত না হওয়া পর্যন্ত বন্ধ রাখুন। ওভাররাইড ও ফলব্যাক কাজ করবে।", wired: true },
  { key: "delivery.fallback.insideDhaka", type: "number", default: 0, group: "delivery", labelEn: "Fallback charge inside Dhaka", labelBn: "ঢাকার ভিতরে ফলব্যাক চার্জ", helpEn: "Used only when no override, cache or live quote exists. 0 means not configured (quote unavailable instead of free).", helpBn: "ওভাররাইড, ক্যাশ বা লাইভ কোটেশন না থাকলে ব্যবহৃত হয়। 0 মানে কনফিগার করা নেই (ফ্রি নয়, কোটেশন অনুপলব্ধ)।", wired: true },
  { key: "delivery.fallback.outsideDhaka", type: "number", default: 0, group: "delivery", labelEn: "Fallback charge outside Dhaka", labelBn: "ঢাকার বাইরে ফলব্যাক চার্জ", helpEn: "Same rules as the inside-Dhaka fallback.", helpBn: "ঢাকার ভিতরের ফলব্যাকের মতোই নিয়ম।", wired: true },
  { key: "delivery.eta.cityMin", type: "number", default: 1, group: "delivery", labelEn: "Dhaka City to Dhaka City minimum days", labelBn: "ঢাকা শহর থেকে ঢাকা শহর সর্বনিম্ন দিন", helpEn: "Courier-lane estimate shown in cart and checkout. Marked unverified until the courier confirms it.", helpBn: "কার্ট ও চেকআউটে দেখানো কুরিয়ার লেনের আনুমানিক সময়। কুরিয়ার নিশ্চিত না করা পর্যন্ত যাচাই করা হয়নি।", wired: true },
  { key: "delivery.eta.cityMax", type: "number", default: 2, group: "delivery", labelEn: "Dhaka City to Dhaka City maximum days", labelBn: "ঢাকা শহর থেকে ঢাকা শহর সর্বোচ্চ দিন", helpEn: "Courier-lane estimate shown in cart and checkout.", helpBn: "কার্ট ও চেকআউটে দেখানো কুরিয়ার লেনের আনুমানিক সময়।", wired: true },
  { key: "delivery.eta.neighbourMin", type: "number", default: 2, group: "delivery", labelEn: "Dhaka City/Sub-Urban neighbour minimum days", labelBn: "ঢাকা শহর/উপশহর প্রতিবেশী সর্বনিম্ন দিন", helpEn: "Covers Dhaka City and Sub-Urban neighbours.", helpBn: "ঢাকা শহর ও উপশহরের প্রতিবেশী এলাকা।", wired: true },
  { key: "delivery.eta.neighbourMax", type: "number", default: 3, group: "delivery", labelEn: "Dhaka City/Sub-Urban neighbour maximum days", labelBn: "ঢাকা শহর/উপশহর প্রতিবেশী সর্বোচ্চ দিন", helpEn: "Covers Dhaka City and Sub-Urban neighbours.", helpBn: "ঢাকা শহর ও উপশহরের প্রতিবেশী এলাকা।", wired: true },
  { key: "delivery.eta.otherMin", type: "number", default: 3, group: "delivery", labelEn: "Other districts minimum days", labelBn: "অন্য জেলার সর্বনিম্ন দিন", helpEn: "Every lane that is not inside Dhaka district.", helpBn: "ঢাকা জেলার বাইরের সব লেন।", wired: true },
  { key: "delivery.eta.otherMax", type: "number", default: 5, group: "delivery", labelEn: "Other districts maximum days", labelBn: "অন্য জেলার সর্বোচ্চ দিন", helpEn: "Every lane that is not inside Dhaka district.", helpBn: "ঢাকা জেলার বাইরের সব লেন।", wired: true },
  { key: "delivery.quote.cacheFreshHours", type: "number", default: 24, group: "delivery", labelEn: "Quote cache fresh window (hours)", labelBn: "কোটেশন ক্যাশ তাজা সময় (ঘণ্টা)", helpEn: "A live quote is reused without a network call for this long.", helpBn: "এই সময়ের মধ্যে নেটওয়ার্ক কল ছাড়াই লাইভ কোটেশন পুনরায় ব্যবহৃত হয়।", wired: true },
  { key: "courier.steadfast.required", type: "boolean", default: false, group: "courier", labelEn: "Require a Steadfast connection", labelBn: "স্টেডফাস্ট সংযোগ বাধ্যতামূলক", helpEn: "When on, a shop without an ACTIVE Steadfast connection cannot publish products or receive new orders. Leave off until sellers are ready.", helpBn: "চালু থাকলে সক্রিয় স্টেডফাস্ট সংযোগ ছাড়া দোকান পণ্য প্রকাশ বা নতুন অর্ডার পাবে না। সেলাররা প্রস্তুত না হলে বন্ধ রাখুন।", wired: true },
  { key: "courier.balance.warnBelow", type: "number", default: -100, group: "courier", labelEn: "Steadfast balance warning (BDT)", labelBn: "স্টেডফাস্ট ব্যালেন্স সতর্কতা (টাকা)", helpEn: "Show a warning at or below this balance. Never blocks booking by itself.", helpBn: "এই ব্যালেন্স বা নিচে হলে সতর্কতা দেখান। নিজে থেকে বুকিং ব্লক করে না।", isSensitive: true, wired: true },
  { key: "courier.balance.criticalBelow", type: "number", default: -200, group: "courier", labelEn: "Steadfast balance critical (BDT)", labelBn: "স্টেডফাস্ট ব্যালেন্স গুরুতর (টাকা)", helpEn: "Show a critical warning at or below this balance.", helpBn: "এই ব্যালেন্স বা নিচে হলে গুরুতর সতর্কতা দেখান।", isSensitive: true, wired: true },
  { key: "courier.autoRestockOnReturnReceived", type: "boolean", default: false, group: "courier", labelEn: "Auto-restock returned parcels", labelBn: "ফেরত পার্সেল স্বয়ংক্রিয় স্টক ফেরত", helpEn: "When on, stock is restored as soon as Steadfast confirms the return was received. Off = notify the seller to confirm.", helpBn: "চালু থাকলে স্টেডফাস্ট ফেরত গ্রহণ নিশ্চিত করলে স্টক ফিরে আসবে। বন্ধ = সেলারকে নিশ্চিত করতে জানান।", wired: true },
  { key: "courier.note.platformLine", type: "string", default: "PlantHaat order. Deliver the full parcel only, no partial delivery. Collect the full COD amount or return the whole parcel.", group: "courier", labelEn: "Rider note (COD)", labelBn: "রাইডার নোট (COD)", helpEn: "Always first in the booking note; riders read English.", helpBn: "বুকিং নোটে সর্বদা প্রথমে; রাইডাররা ইংরেজি পড়েন।", wired: true },
  { key: "courier.note.prepaidLine", type: "string", default: "PlantHaat order. PREPAID: do not collect any money. Deliver the full parcel only.", group: "courier", labelEn: "Rider note (prepaid)", labelBn: "রাইডার নোট (প্রিপেইড)", helpEn: "Used instead of the COD line when cod_amount is 0.", helpBn: "cod_amount 0 হলে COD লাইনের বদলে ব্যবহৃত।", wired: true },
  { key: "courier.cod.feePercent", type: "number", default: 1, group: "courier", labelEn: "Steadfast COD collection fee (%)", labelBn: "স্টেডফাস্ট COD কালেকশন ফি (%)", helpEn: "Only used for the seller estimate; Steadfast decides the real fee.", helpBn: "শুধু সেলারের অনুমানের জন্য; আসল ফি স্টেডফাস্ট নির্ধারণ করে।", wired: true },
  { key: "courier.payout.expectedDays", type: "number", default: 14, group: "courier", labelEn: "Steadfast payout expected within (days)", labelBn: "স্টেডফাস্ট পেআউট প্রত্যাশিত সময় (দিন)", helpEn: "Only flags a delivered COD order that has not appeared in any Steadfast payout after this many days. Informational, never moves money.", helpBn: "এই দিন পরে কোনো স্টেডফাস্ট পেআউটে না এলে ডেলিভারি হওয়া COD অর্ডার ফ্ল্যাগ করে। শুধু তথ্য, টাকা নড়ে না।", wired: true },
  { key: "delivery.variance.alertAboveBdt", type: "number", default: 20, group: "delivery", labelEn: "Delivery variance alert above (BDT)", labelBn: "ডেলিভারি ভ্যারিয়েন্স সতর্কতা (টাকা)", helpEn: "Notify once per lane per week when at least 10 delivered orders in 30 days average more than this above the quote. 0 disables.", helpBn: "৩০ দিনে অন্তত ১০টি ডেলিভারির গড় কোটের চেয়ে এই পরিমাণ বেশি হলে প্রতি লেনে সপ্তাহে একবার জানায়। ০ বন্ধ করে।", wired: true },
  { key: "courier.pickupDelayHours", type: "number", default: 48, group: "courier", labelEn: "Pickup delay alert (hours)", labelBn: "পিকআপ বিলম্ব সতর্কতা (ঘণ্টা)", helpEn: "Notify the seller and open PICKUP_DELAYED when a booked parcel is still PACKED with no real tracking after this many hours. 6-168.", helpBn: "বুক করা পার্সেল এত ঘণ্টা পরেও PACKED এবং প্রকৃত ট্র্যাকিং না থাকলে বিক্রেতাকে জানানো হয়। ৬-১৬৮।", wired: true },
  { key: "courier.lostFallbackHours", type: "number", default: 24, group: "courier", labelEn: "Lost-connection fallback (hours)", labelBn: "সংযোগ হারানোর ফলব্যাক (ঘণ্টা)", helpEn: "After the connection has not been ACTIVE this long, a BOOKED parcel can be completed manually by the seller. 1-168 hours.", helpBn: "সংযোগ এতক্ষণ ACTIVE না থাকলে বিক্রেতা BOOKED পার্সেল ম্যানুয়ালি সম্পন্ন করতে পারবেন। ১-১৬৮ ঘণ্টা।", wired: true },
  { key: "courier.refundSlaDays", type: "number", default: 3, group: "courier", labelEn: "Courier refund SLA (days)", labelBn: "কুরিয়ার রিফান্ড SLA (দিন)", helpEn: "Open an admin issue when a courier-failed advance refund obligation is still unprocessed after this many days. 1-30.", helpBn: "কুরিয়ার-ব্যর্থ অ্যাডভান্স রিফান্ড এই দিন পরেও অপ্রক্রিয়াকৃত থাকলে অ্যাডমিন ইস্যু খোলে। ১-৩০।", wired: false },
  { key: "calendar.weeklyOffDays", type: "string", default: "5,6", group: "payments", labelEn: "Weekly off days (0=Sun..6=Sat)", labelBn: "সাপ্তাহিক বন্ধ (০=রবি..৬=শনি)", helpEn: "Comma-separated day numbers excluded from refund deadlines. Default Friday and Saturday.", helpBn: "কমা দিয়ে আলাদা দিনের সংখ্যা; রিফান্ড ডেডলাইনে বাদ যায়। ডিফল্ট শুক্র ও শনি।", wired: true },
  { key: "refund.confirmCallWorkingDays", type: "number", default: 4, group: "payments", labelEn: "Confirm-call deadline (working days)", labelBn: "কনফার্ম কল ডেডলাইন (কর্মদিবস)", helpEn: "Staff must phone the customer within this many working days of the request. 1-15.", helpBn: "অনুরোধের পর এই কর্মদিবসের মধ্যে স্টাফকে কাস্টমারকে ফোন করতে হবে। ১-১৫।", wired: true },
  { key: "refund.payAfterConfirmWorkingDays", type: "number", default: 2, group: "payments", labelEn: "Pay-after-confirm deadline (working days)", labelBn: "কনফার্মের পর পেমেন্ট ডেডলাইন (কর্মদিবস)", helpEn: "Refund must be paid within this many working days after confirmation. 1-15.", helpBn: "কনফার্মের পর এই কর্মদিবসের মধ্যে রিফান্ড পরিশোধ করতে হবে। ১-১৫।", wired: true },
  { key: "courier.webhookRetentionDays", type: "number", default: 90, group: "courier", labelEn: "Webhook retention (days)", labelBn: "ওয়েবহুক সংরক্ষণ (দিন)", helpEn: "Purge stored raw webhook events older than this. 1-3650.", helpBn: "এর চেয়ে পুরোনো কাঁচা ওয়েবহুক ইভেন্ট মুছে ফেলা হয়। ১-৩৬৫০।", wired: true },
  { key: "courier.attemptRetentionDays", type: "number", default: 180, group: "courier", labelEn: "Booking-attempt retention (days)", labelBn: "বুকিং প্রচেষ্টা সংরক্ষণ (দিন)", helpEn: "Purge booking attempts older than this. 1-3650.", helpBn: "এর চেয়ে পুরোনো বুকিং প্রচেষ্টা মুছে ফেলা হয়। ১-৩৬৫০।", wired: true },
  { key: "courier.webhookMaxAgeHours", type: "number", default: 24, group: "courier", labelEn: "Webhook max age (hours)", labelBn: "ওয়েবহুক সর্বোচ্চ বয়স (ঘণ্টা)", helpEn: "Reject webhook hints whose updated_at is older than this. 1-168.", helpBn: "এই সময়ের চেয়ে পুরোনো updated_at থাকলে ওয়েবহুক হিন্ট বাতিল হয়। ১-১৬৮।", wired: true },
  { key: "courier.webhookRatePerMinute", type: "number", default: 120, group: "courier", labelEn: "Webhook events per connection/minute", labelBn: "প্রতি সংযোগে প্রতি মিনিটে ওয়েবহুক ইভেন্ট", helpEn: "Cap stored webhook events per connection. 10-1000.", helpBn: "প্রতি সংযোগে সংরক্ষিত ওয়েবহুক ইভেন্টের সীমা। ১০-১০০০।", wired: true },
  { key: "courier.pickup.defaultEstimate", type: "number", default: 1, group: "courier", labelEn: "Default pickup estimate", labelBn: "ডিফল্ট পিকআপ সংখ্যা", helpEn: "Fallback estm_qty when the shop has no other PACKED parcels.", helpBn: "দোকানে অন্য প্যাকড পার্সেল না থাকলে estm_qty এর ডিফল্ট।", wired: false },
  { key: "delivery.quote.staleDays", type: "number", default: 30, group: "delivery", labelEn: "Quote stale window (days)", labelBn: "কোটেশন পুরনো সময় (দিন)", helpEn: "A stale quote may be shown for this long, and is always preferred over the fallback.", helpBn: "পুরনো কোটেশন এই সময় পর্যন্ত দেখানো যায়, এবং ফ্যালব্যাকের চেয়ে সবসময় অগ্রাধিকার পায়।", wired: true },
  { key: "courier.cancelApprovalPendingHours", type: "number", default: 48, group: "courier", labelEn: "Cancellation approval pending alert (hours)", labelBn: "বাতিল অনুমোদনের অপেক্ষা সতর্কতা (ঘণ্টা)", helpEn: "Notify the seller at once and open one admin issue when a Steadfast cancellation request is still awaiting merchant approval after this many hours. 6-168.", helpBn: "স্টেডফাস্ট বাতিল অনুরোধ এই সময়ের বেশি অনুমোদনের অপেক্ষায় থাকলে বিক্রেতাকে জানান এবং একটি অ্যাডমিন ইস্যু খুলুন। 6-168।", wired: true },
];

export const SETTING_DEFAULTS = Object.fromEntries(
  SETTINGS_REGISTRY.map((setting) => [setting.key, setting.default]),
);
export class SettingValidationError extends Error {
  constructor(
    message: string,
    readonly details?: Record<string, string>,
  ) {
    super(message);
    this.name = "SettingValidationError";
  }
}

const BD_MOBILE = /^01[3-9]\d{8}$/;

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Same-site relative path or an absolute https URL. Blocks javascript:, data:, //host and other schemes. */
export function isSafePublicLink(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const href = value.trim();
  if (href === "") return false;
  if (href.startsWith("//")) return false;
  if (href.startsWith("/")) return true;
  return /^https:\/\/[^\s]+$/i.test(href);
}

function localizedText(value: unknown, field: string, maxLength: number, allowEmpty = false): void {
  if (!isRecord(value)) {
    throw new SettingValidationError(`${field} must have bn and en text`);
  }
  for (const locale of ["bn", "en"] as const) {
    const text = value[locale];
    if (typeof text !== "string") {
      throw new SettingValidationError(`${field}.${locale} must be text`);
    }
    if (!allowEmpty && text.trim().length === 0) {
      throw new SettingValidationError(`${field}.${locale} cannot be empty`);
    }
    if (text.length > maxLength) {
      throw new SettingValidationError(`${field}.${locale} must be ${maxLength} characters or fewer`);
    }
  }
}

export interface HeroChipValue {
  labelBn: string;
  labelEn: string;
  href: string;
}

function advanceIsLive(): boolean {
  return true;
}

export function effectiveAdvanceFrom(values: Record<string, unknown>): boolean {
  if (!advanceIsLive() || values["payment.advance.enabled"] !== true) return false;
  return ADVANCE_PROVIDERS.some((provider) => {
    const meta = ADVANCE_PROVIDER_META[provider];
    return values[meta.enabledKey] === true && BD_MOBILE.test(stringValue(values[meta.numberKey]));
  });
}

export function validateSettingValue(key: string, value: unknown): void {
  const definition = SETTINGS_REGISTRY.find((setting) => setting.key === key);
  if (!definition) throw new SettingValidationError(`Unknown setting: ${key}`);
  if (definition.type === "boolean" && typeof value !== "boolean") {
    throw new SettingValidationError(`${key} must be a boolean`);
  }
  if (definition.type === "number" && (typeof value !== "number" || !Number.isFinite(value))) {
    throw new SettingValidationError(`${key} must be a finite number`);
  }
  if (definition.type === "string" && typeof value !== "string") {
    throw new SettingValidationError(`${key} must be a string`);
  }
  if (
    definition.type === "string" &&
    key.startsWith("courier.note.") &&
    typeof value === "string" &&
    value.trim().length > 480
  ) {
    throw new SettingValidationError("Rider note must be 480 characters or fewer");
  }
  if (definition.type === "json" && value === undefined) {
    throw new SettingValidationError(`${key} must be JSON`);
  }

  if (key === "calendar.weeklyOffDays" && typeof value === "string") {
    const days = value
      .split(",")
      .map((item) => Number(item.trim()))
      .filter((item) => Number.isInteger(item));
    if (
      days.length === 0 ||
      days.some((day) => day < 0 || day > 6) ||
      new Set(days).size !== days.length
    ) {
      throw new SettingValidationError("Weekly off days must be unique day numbers 0-6");
    }
  }
  if (typeof value === "number") {
    if (key === "refund.confirmCallWorkingDays" && (value < 1 || value > 15 || !Number.isInteger(value))) {
      throw new SettingValidationError("Confirm-call deadline must be a whole number 1-15 working days");
    }
    if (
      key === "refund.payAfterConfirmWorkingDays" &&
      (value < 1 || value > 15 || !Number.isInteger(value))
    ) {
      throw new SettingValidationError("Pay-after-confirm deadline must be a whole number 1-15 working days");
    }
    if (key === "commission.default" && (value < 0 || value > 100)) {
      throw new SettingValidationError("Commission must be between 0 and 100");
    }
    if (key === "payment.expiryHours" && (value < 1 || value > 168)) {
      throw new SettingValidationError("Payment expiry must be 1–168 hours");
    }
    if (key === "payment.slaHours" && (value < 1 || value > 720)) {
      throw new SettingValidationError("Payment SLA must be 1–720 hours");
    }
    if (key === "payment.lateGraceHours" && (value < 0 || value > 720)) {
      throw new SettingValidationError("Late grace must be 0–720 hours");
    }
    if (key === "return.windowHours" && (value < 1 || value > 720)) {
      throw new SettingValidationError("Return window must be 1–720 hours");
    }
    if (key === "return.maxEvidencePhotos" && (value < 1 || value > 20)) {
      throw new SettingValidationError("Dispute photos must be 1–20");
    }
    if (key === "return.disputeSellerHours" && (value < 1 || value > 720)) {
      throw new SettingValidationError("Seller response window must be 1–720 hours");
    }
    if (key === "payout.maxPendingRequests" && (value < 0 || value > 20)) {
      throw new SettingValidationError("Pending withdrawal limit must be 0–20");
    }
    if (key === "withdrawal.payWithinHours" && (value < 1 || value > 168)) {
      throw new SettingValidationError("Withdrawal due window must be 1-168 hours");
    }
    if (key === "payout.dueSoonHours" && (value < 0 || value > 168)) {
      throw new SettingValidationError("Withdrawal due-soon warning must be 0-168 hours");
    }
    if (key === "payout.cooldownHours" && (value < 0 || value > 720)) {
      throw new SettingValidationError("Payout cooldown must be 0–720 hours");
    }
    if (key === "payout.minimumAmount" && value < 0) {
      throw new SettingValidationError("Minimum withdrawal cannot be negative");
    }
    if (key === "order.codMaxAmount" && value < 0) {
      throw new SettingValidationError("COD maximum cannot be negative");
    }
    if (key === "dues.warnAtPercent" && (value < 1 || value > 100 || !Number.isInteger(value))) {
      throw new SettingValidationError("Dues warning percent must be a whole number 1-100");
    }
    if (key === "wallet.codDuesLimit" && value < 0) {
      throw new SettingValidationError("COD dues limit cannot be negative");
    }
    if (key === "security.access.ttlMinutes" && (value < 1 || value > 1440)) {
      throw new SettingValidationError("Access token lifetime must be 1-1440 minutes");
    }
    if (
      ["security.refresh.customer.days", "security.refresh.seller.days", "security.refresh.admin.days"].includes(
        key,
      ) &&
      (value < 1 || value > 365)
    ) {
      throw new SettingValidationError("Session lifetime must be between 1 and 365 days");
    }
    if (
      [
        "security.refresh.customer.maxDays",
        "security.refresh.seller.maxDays",
        "security.refresh.admin.maxDays",
      ].includes(key) &&
      (value < 1 || value > 730)
    ) {
      throw new SettingValidationError("Maximum session lifetime must be between 1 and 730 days");
    }
    if (key === "security.refresh.graceSeconds" && (value < 0 || value > 300)) {
      throw new SettingValidationError("Refresh grace window must be 0-300 seconds");
    }
    if (key === "upload.orphanGraceDays" && (value < 1 || value > 30)) {
      throw new SettingValidationError("Orphan upload grace must be 1–30 days");
    }
    if (key === "home.highlights.intervalSeconds" && (value < 4 || value > 12)) {
      throw new SettingValidationError("Highlights interval must be 4–12 seconds");
    }
    if (key === "home.highlights.maxSlides" && (value < 1 || value > 10)) {
      throw new SettingValidationError("Highlights maximum must be 1–10 slides");
    }
    if (key === "courier.cod.feePercent" && (value < 0 || value > 5)) {
      throw new SettingValidationError("Steadfast COD fee must be 0-5 percent");
    }
    if (key === "courier.payout.expectedDays" && (value < 3 || value > 60 || !Number.isInteger(value))) {
      throw new SettingValidationError("Payout expected days must be a whole number 3-60");
    }
    if (
      key === "delivery.variance.alertAboveBdt" &&
      (value < 0 || value > 100000 || !Number.isInteger(value))
    ) {
      throw new SettingValidationError("Delivery variance alert must be a whole number 0-100000");
    }
    if (key === "courier.pickupDelayHours" && (value < 6 || value > 168 || !Number.isInteger(value))) {
      throw new SettingValidationError("Pickup delay must be a whole number 6-168 hours");
    }
    if (key === "courier.lostFallbackHours" && (value < 1 || value > 168 || !Number.isInteger(value))) {
      throw new SettingValidationError("Lost-connection fallback must be a whole number 1-168 hours");
    }
    if (key === "courier.refundSlaDays" && (value < 1 || value > 30 || !Number.isInteger(value))) {
      throw new SettingValidationError("Courier refund SLA must be a whole number 1-30 days");
    }
    if (
      key === "courier.cancelApprovalPendingHours" &&
      (value < 6 || value > 168 || !Number.isInteger(value))
    ) {
      throw new SettingValidationError("Cancellation approval alert must be a whole number 6-168 hours");
    }
    if (
      (key === "courier.webhookRetentionDays" || key === "courier.attemptRetentionDays") &&
      (value < 1 || value > 3650 || !Number.isInteger(value))
    ) {
      throw new SettingValidationError("Retention must be a whole number 1-3650 days");
    }
    if (key === "courier.webhookMaxAgeHours" && (value < 1 || value > 168 || !Number.isInteger(value))) {
      throw new SettingValidationError("Webhook max age must be a whole number 1-168 hours");
    }
    if (key === "courier.webhookRatePerMinute" && (value < 10 || value > 1000 || !Number.isInteger(value))) {
      throw new SettingValidationError("Webhook rate must be a whole number 10-1000 per minute");
    }
    if (key === "courier.pickup.defaultEstimate" && (value < 1 || value > 100 || !Number.isInteger(value))) {
      throw new SettingValidationError("Default pickup estimate must be a whole number 1-100");
    }
    if (key.startsWith("delivery.eta.") && (value < 0 || value > 60 || !Number.isInteger(value))) {
      throw new SettingValidationError("Delivery ETA must be a whole number of days 0-60");
    }
    if (key === "delivery.quote.cacheFreshHours" && (value < 0 || value > 720)) {
      throw new SettingValidationError("Quote fresh window must be 0-720 hours");
    }
    if (key === "delivery.quote.staleDays" && (value < 1 || value > 365)) {
      throw new SettingValidationError("Quote stale window must be 1-365 days");
    }
    if (
      (key === "delivery.fallback.insideDhaka" ||
        key === "delivery.fallback.outsideDhaka") &&
      (value < 0 || value > 100000)
    ) {
      throw new SettingValidationError("Delivery fallback must be 0-100000");
    }
    if (
      (key === "delivery.fallback.insideDhaka" ||
        key === "delivery.fallback.outsideDhaka") &&
      !Number.isInteger(value)
    ) {
      throw new SettingValidationError("Delivery fallback must be a whole taka amount");
    }
  }

  if (key === "home.hero.headline") {
    localizedText(value, "home.hero.headline", 60);
  }
  if (key === "home.hero.subheadline") {
    localizedText(value, "home.hero.subheadline", 140);
  }
  if (key === "home.highlights.title") {
    localizedText(value, "home.highlights.title", 40, true);
  }
  if (key === "home.hero.chips") {
    if (!Array.isArray(value)) {
      throw new SettingValidationError("home.hero.chips must be a list");
    }
    if (value.length > 8) {
      throw new SettingValidationError("Use at most 8 hero chips");
    }
    value.forEach((chip, index) => {
      if (!isRecord(chip)) {
        throw new SettingValidationError(`Chip ${index + 1} is invalid`);
      }
      localizedText(
        { bn: chip.labelBn, en: chip.labelEn },
        `Chip ${index + 1} label`,
        40,
      );
      if (!isSafePublicLink(chip.href)) {
        throw new SettingValidationError(
          `Chip ${index + 1} must link to a same-site path or an https URL`,
        );
      }
    });
  }
  if (key === "home.hero.image") {
    if (!isRecord(value)) {
      throw new SettingValidationError("home.hero.image must be an object");
    }
    const url = stringValue(value.url);
    const mobileUrl = stringValue(value.mobileUrl);
    if (url !== "" && !isSafePublicLink(url)) {
      throw new SettingValidationError("Hero image URL must be https or a same-site path");
    }
    if (mobileUrl !== "" && !isSafePublicLink(mobileUrl)) {
      throw new SettingValidationError("Hero mobile image URL must be https or a same-site path");
    }
    localizedText({ bn: value.altBn ?? "", en: value.altEn ?? "" }, "Hero image alt", 120, true);
    for (const field of ["focalX", "focalY"] as const) {
      const focal = value[field];
      if (focal !== undefined && (typeof focal !== "number" || focal < 0 || focal > 100)) {
        throw new SettingValidationError(`${field} must be between 0 and 100`);
      }
    }
  }
  if (
    [
      "payment.bkash.number",
      "payment.nagad.number",
      "payment.rocket.number",
      "payment.upay.number",
      "support.whatsapp",
      "support.phone",
    ].includes(key) &&
    typeof value === "string" &&
    value.trim() !== "" &&
    !BD_MOBILE.test(value.trim())
  ) {
    throw new SettingValidationError(`${key} must be a valid Bangladesh mobile number`);
  }
}

export function validateSettingsMap(
  values: Record<string, unknown>,
  current: Record<string, unknown>,
): void {
  const details: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    try {
      validateSettingValue(key, value);
    } catch (error) {
      details[key] = error instanceof Error ? error.message : "Invalid setting";
    }
  }

  const merged = { ...current, ...values };
  const providers = ADVANCE_PROVIDERS.map((provider) => ({
    enabled: ADVANCE_PROVIDER_META[provider].enabledKey,
    number: ADVANCE_PROVIDER_META[provider].numberKey,
    label: ADVANCE_PROVIDER_META[provider].label,
  }));
  const readyProviders = providers.filter((provider) => {
    const number = stringValue(merged[provider.number]);
    return merged[provider.enabled] === true && BD_MOBILE.test(number);
  });
  for (const provider of providers) {
    if (merged[provider.enabled] === true) {
      const number = stringValue(merged[provider.number]);
      if (!BD_MOBILE.test(number)) {
        details[provider.enabled] =
          `${provider.label} cannot be enabled without a valid receiving number`;
      }
    }
  }
  if (merged["payment.advance.enabled"] === true && readyProviders.length === 0) {
    details["payment.advance.enabled"] =
      "Advance payment requires at least one enabled provider with a valid number";
  }
  if (merged["payment.cod.enabled"] === false) {
    const effectiveAdvance = effectiveAdvanceFrom(merged);
    if (!effectiveAdvance) {
      details["payment.cod.enabled"] =
        "COD cannot be disabled until Advance payment is live and a provider number is configured";
    }
  }
  for (const role of ["customer", "seller", "admin"] as const) {
    const sliding = Number(merged[`security.refresh.${role}.days`]);
    const absolute = Number(merged[`security.refresh.${role}.maxDays`]);
    if (Number.isFinite(sliding) && Number.isFinite(absolute) && absolute < sliding) {
      details[`security.refresh.${role}.maxDays`] =
        `Maximum lifetime cannot be shorter than the sliding lifetime for ${role}`;
    }
  }
  if (Object.keys(details).length > 0) {
    throw new SettingValidationError("Some settings are invalid", details);
  }
}

export function publicSettingKeys(): string[] {
  return SETTINGS_REGISTRY.filter((setting) => setting.isPublic).map((setting) => setting.key);
}

export function maskSensitive(values: Record<string, unknown>): Record<string, unknown> {
  const sensitive = new Set(
    SETTINGS_REGISTRY.filter((setting) => setting.isSensitive).map((setting) => setting.key),
  );
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, sensitive.has(key) ? "••••••" : value]),
  );
}
