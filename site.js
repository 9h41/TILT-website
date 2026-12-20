(function () {
  const params = new URLSearchParams(window.location.search);

  // App Store Connect provider id (the numeric "pt" campaign parameter), taken from
  // a campaign link generated in App Analytics. Without it, App Store links carry
  // ct and mt but no pt, and campaign taps are not attributed. Digits only.
  const APP_STORE_PROVIDER_ID = "127845999";

  const GA_MEASUREMENT_ID = "G-ZT14P7S77B";
  const CAMPAIGN_FIELDS = ["source", "medium", "campaign", "content"];
  const CAMPAIGN_DEFAULTS = { source: "website", medium: "referral" };

  // Lowercase letters, digits, "_" and "-" only, at most 64 characters.
  function sanitizeCampaignValue(value) {
    if (typeof value !== "string") return "";
    return value.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9_-]/g, "").slice(0, 64);
  }

  // utm_* values of the current URL, sanitised. Nothing is stored: the values travel in the
  // address of internal links, and the store links are built from this page's URL only.
  function currentCampaign() {
    const fromUrl = {};
    CAMPAIGN_FIELDS.forEach((field) => {
      const value = sanitizeCampaignValue(params.get("utm_" + field) || "");
      if (value) fromUrl[field] = value;
    });

    const result = {};
    CAMPAIGN_FIELDS.forEach((field) => {
      const value = fromUrl[field] || CAMPAIGN_DEFAULTS[field] || "";
      if (value) result[field] = value;
    });
    return { fromUrl, effective: result };
  }

  // Keep the visitor's own utm values on links to other pages of this site (language switch,
  // Premium, Privacy, Terms, Home) so they survive navigation without any storage.
  function carryCampaignOnInternalLinks(fromUrl) {
    if (Object.keys(fromUrl).length === 0) return;
    document.querySelectorAll("a[href]").forEach((link) => {
      if (link.dataset.store) return;
      const href = link.getAttribute("href");
      if (!href || href.startsWith("#") || /^(mailto:|tel:|javascript:)/i.test(href)) return;
      let url;
      try {
        url = new URL(href, window.location.href);
      } catch (error) {
        return;
      }
      if (url.origin !== window.location.origin) return;
      Object.keys(fromUrl).forEach((field) => url.searchParams.set("utm_" + field, fromUrl[field]));
      link.setAttribute("href", url.pathname + url.search + url.hash);
    });
  }

  function applyStoreCampaign() {
    const links = document.querySelectorAll("a[data-store]");
    if (links.length === 0) return;
    const campaign = currentCampaign().effective;

    links.forEach((link) => {
      if (!link.dataset.baseHref) link.dataset.baseHref = link.getAttribute("href");
      const url = new URL(link.dataset.baseHref, window.location.href);

      if (link.dataset.store === "play") {
        // Install Referrer: a single URL-encoded utm query string.
        const referrer = CAMPAIGN_FIELDS
          .filter((field) => campaign[field])
          .map((field) => "utm_" + field + "=" + campaign[field])
          .join("&");
        url.searchParams.set("referrer", referrer);
      } else if (link.dataset.store === "appstore") {
        // Campaign token: 40 characters at most, built from source and campaign.
        const token = [campaign.source, campaign.campaign].filter(Boolean).join("_").slice(0, 40);
        if (token) url.searchParams.set("ct", token);
        url.searchParams.set("mt", "8");
        if (/^[0-9]+$/.test(APP_STORE_PROVIDER_ID)) url.searchParams.set("pt", APP_STORE_PROVIDER_ID);
      } else {
        return;
      }
      link.setAttribute("href", url.toString());
    });
  }

  function applyDevicePlatform() {
    const hero = document.querySelector(".hero-device");
    if (!hero) return;

    const forcedDevice = params.get("device")?.toLowerCase();
    const userAgent = navigator.userAgent || "";
    const isAndroid = /Android/i.test(userAgent);
    const isIOS = /iPad|iPhone|iPod/i.test(userAgent)
      || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const platform = ["android", "ios"].includes(forcedDevice)
      ? forcedDevice
      : isAndroid ? "android" : isIOS ? "ios" : window.matchMedia("(max-width: 767px)").matches ? "android" : "";

    hero.classList.toggle("hero-device--android", platform === "android");
    hero.classList.toggle("hero-device--ios", platform === "ios");
  }

  function loadAnalytics() {
    if (document.querySelector("script[data-tilt-analytics]")) return;

    const script = document.createElement("script");
    script.async = true;
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + GA_MEASUREMENT_ID;
    script.dataset.tiltAnalytics = "true";
    document.head.appendChild(script);

    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function gtag() { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", GA_MEASUREMENT_ID);
  }

  // Delete every _ga* cookie. Google Analytics writes them on the registrable domain
  // (for example .9h41.org) with path "/", so each parent domain is tried as well as the host.
  function deleteAnalyticsCookies() {
    const names = document.cookie
      .split(";")
      .map((entry) => entry.split("=")[0].trim())
      .filter((name) => name.startsWith("_ga"));
    if (names.length === 0) return;

    const labels = window.location.hostname.split(".");
    const domains = [""];
    for (let i = 0; i < labels.length - 1; i += 1) {
      const domain = labels.slice(i).join(".");
      domains.push("domain=" + domain, "domain=." + domain);
    }
    const expired = "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=/";
    names.forEach((name) => {
      domains.forEach((domain) => {
        document.cookie = name + expired + (domain ? "; " + domain : "");
      });
    });
  }

  // Withdrawal: Google's documented opt-out flag, denied consent, and the cookies removed.
  function stopAnalytics() {
    window["ga-disable-" + GA_MEASUREMENT_ID] = true;
    if (typeof window.gtag === "function") {
      window.gtag("consent", "update", { analytics_storage: "denied" });
    }
    deleteAnalyticsCookies();
  }

  function readConsent() {
    try {
      return window.localStorage.getItem("tilt.analyticsConsent");
    } catch (error) {
      return null;
    }
  }

  function writeConsent(value) {
    try {
      if (value === null) window.localStorage.removeItem("tilt.analyticsConsent");
      else window.localStorage.setItem("tilt.analyticsConsent", value);
    } catch (error) {
      // Storage blocked: the choice applies to this page view only.
    }
  }

  function buildConsentBanner() {
    const consent = readConsent();
    if (consent === "accepted") {
      loadAnalytics();
      return;
    }
    // No consent: make sure no analytics cookie from an earlier session is left behind.
    deleteAnalyticsCookies();
    if (consent === "declined") return;

    const template = document.getElementById("consent-template");
    const banner = template?.content.firstElementChild?.cloneNode(true);
    if (!banner) return;

    banner.querySelector('[data-consent-action="decline"]')?.addEventListener("click", () => {
      writeConsent("declined");
      banner.remove();
    });
    banner.querySelector('[data-consent-action="accept"]')?.addEventListener("click", () => {
      writeConsent("accepted");
      loadAnalytics();
      banner.remove();
    });

    document.body.appendChild(banner);
  }

  function bindConsentSettings() {
    document.querySelectorAll("[data-consent-settings]").forEach((link) => {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        stopAnalytics();
        writeConsent(null);
        window.location.reload();
      });
    });
  }

  applyDevicePlatform();
  applyStoreCampaign();
  bindConsentSettings();
  buildConsentBanner();
  // After the banner exists, so its privacy link carries the campaign values too.
  carryCampaignOnInternalLinks(currentCampaign().fromUrl);
})();
