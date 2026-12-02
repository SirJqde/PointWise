import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

interface TargetSite {
  name: string;
  url?: string;
  html?: string;
}

const TARGET_SITES: TargetSite[] = [
  { name: "wikipedia_main", url: "https://en.wikipedia.org/wiki/Main_Page" },
  { name: "duckduckgo", url: "https://html.duckduckgo.com/html/" },
  { name: "python_org", url: "https://www.python.org/" },
  { name: "mdn_web_docs", url: "https://developer.mozilla.org/en-US/" },
  { name: "hacker_news", url: "https://news.ycombinator.com/" },
  { name: "github_explore", url: "https://github.com/explore" },
  { name: "w3schools_forms", url: "https://www.w3schools.com/html/html_forms.asp" },
  { name: "httpbin_forms", url: "https://httpbin.org/forms/post" },
  { name: "the_internet_login", url: "https://the-internet.herokuapp.com/login" },
  { name: "the_internet_upload", url: "https://the-internet.herokuapp.com/upload" },
  { name: "the_internet_dropdown", url: "https://the-internet.herokuapp.com/dropdown" },
  { name: "gov_uk", url: "https://www.gov.uk/" },
  { name: "usa_gov", url: "https://www.usa.gov/" },
  { name: "npm_js", url: "https://www.npmjs.com/" },
  { name: "archive_org", url: "https://archive.org/" },
  // Realistic local portal fixtures (ensure login, upload, search, booking, and checkout forms are always covered)
  {
    name: "fixture_bus_pass_portal",
    html: `<!DOCTYPE html><html><head><title>State Transport Student Bus Pass Portal</title></head><body>
      <header>
        <a href="/home">Home</a>
        <a href="/track">Track Application</a>
        <a href="/faq">Help & FAQ</a>
      </header>
      <main>
        <h1>Apply for Bus Pass</h1>
        <form id="pass-form">
          <label for="pass-type">Pass Category</label>
          <select id="pass-type" name="passType">
            <option value="student">Student Pass</option>
            <option value="monthly">Monthly Commuter Pass</option>
            <option value="senior">Senior Citizen Pass</option>
          </select>
          <label for="full-name">Applicant Full Name</label>
          <input id="full-name" name="fullName" type="text" placeholder="Enter full name" />
          <label for="college-id">Institution Code</label>
          <input id="college-id" name="collegeCode" type="text" placeholder="Enter school or college code" />
          <label for="id-upload">Upload Student ID Card (PDF/JPG)</label>
          <input id="id-upload" name="studentIdDoc" type="file" accept=".pdf,.jpg,.png" />
          <button id="apply-btn" type="submit">Apply Online</button>
          <button id="reset-btn" type="reset">Clear Form</button>
        </form>
      </main>
    </body></html>`,
  },
  {
    name: "fixture_train_booking",
    html: `<!DOCTYPE html><html><head><title>National Rail Ticket Booking</title></head><body>
      <nav>
        <a href="/pnr">PNR Status</a>
        <a href="/schedule">Train Schedule</a>
        <a href="/cancel">Cancel Ticket</a>
      </nav>
      <main>
        <h1>Book Train Tickets</h1>
        <form>
          <label for="from-station">From Station</label>
          <input id="from-station" type="text" placeholder="Origin city or station code" />
          <label for="to-station">To Station</label>
          <input id="to-station" type="text" placeholder="Destination city or station code" />
          <label for="travel-date">Journey Date</label>
          <input id="travel-date" type="date" />
          <label for="quota">Quota</label>
          <select id="quota"><option>General</option><option>Tatkal</option><option>Ladies</option></select>
          <button id="search-trains" type="submit">Search Trains</button>
        </form>
      </main>
    </body></html>`,
  },
  {
    name: "fixture_licence_renewal",
    html: `<!DOCTYPE html><html><head><title>Transport Services — Driving Licence Renewal</title></head><body>
      <aside>
        <a href="/learners">Apply for Learner Licence</a>
        <a href="/status">Check Application Status</a>
      </aside>
      <main>
        <h1>Online Driving Licence Services</h1>
        <form>
          <label for="dl-number">Driving Licence Number</label>
          <input id="dl-number" type="text" placeholder="DL-0420180012345" />
          <label for="dob">Date of Birth</label>
          <input id="dob" type="date" />
          <label for="medical-cert">Upload Medical Certificate (Form 1A)</label>
          <input id="medical-cert" type="file" />
          <button id="renew-dl-btn" type="button">Proceed to Renewal</button>
        </form>
      </main>
    </body></html>`,
  },
  {
    name: "fixture_ecommerce_product",
    html: `<!DOCTYPE html><html><head><title>ShopLite — Wireless Mouse</title></head><body>
      <header>
        <input id="site-search" type="search" placeholder="Search products, brands and more" />
        <button id="search-go" type="submit">Search</button>
        <a href="/cart" id="cart-link">View Cart (1)</a>
        <a href="/orders">My Orders</a>
      </header>
      <main>
        <h1>Ergonomic Wireless Mouse</h1>
        <label for="color-select">Color</label>
        <select id="color-select"><option>Matte Black</option><option>Silver</option></select>
        <button id="add-to-cart" type="button">Add to Cart</button>
        <button id="buy-now" type="button">Buy Now</button>
        <button id="wishlist" type="button">Save to Wishlist</button>
      </main>
    </body></html>`,
  },
  {
    name: "fixture_account_settings",
    html: `<!DOCTYPE html><html><head><title>Account & Security Settings</title></head><body>
      <nav>
        <a href="/profile">Profile</a>
        <a href="/security">Security & Password</a>
        <a href="/billing">Billing</a>
      </nav>
      <main>
        <h1>Profile Settings</h1>
        <form>
          <label for="display-name">Display Name</label>
          <input id="display-name" type="text" placeholder="Your name" />
          <label for="avatar-upload">Change Profile Photo</label>
          <input id="avatar-upload" type="file" accept="image/*" />
          <label for="language-pref">Preferred Language</label>
          <select id="language-pref"><option>English</option><option>Hindi</option></select>
          <button id="save-profile" type="submit">Save Changes</button>
          <button id="delete-account" type="button" disabled>Delete Account</button>
        </form>
      </main>
    </body></html>`,
  },
];

const CHROME_SHIM = `
  window.chrome = window.chrome || {
    runtime: {
      id: "pointwise-capture",
      sendMessage: async () => ({}),
      getURL: (p) => p,
    },
    storage: {
      local: { get: (_k, cb) => cb && cb({}), set: async () => {}, remove: async () => {} },
      session: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    },
  };
`;

async function main(): Promise<void> {
  const rootDir = process.cwd();
  const helperPath = path.join(rootDir, "ml", "scripts", "snapshot-helper.js");
  if (!fs.existsSync(helperPath)) {
    throw new Error(`Missing ${helperPath}. Run esbuild on ml/scripts/snapshot-entry.ts first.`);
  }
  const helperCode = fs.readFileSync(helperPath, "utf-8");

  const outDir = path.join(rootDir, "ml", "data", "raw_snapshots");
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    bypassCSP: true,
    viewport: { width: 1280, height: 800 },
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  });
  await context.addInitScript(CHROME_SHIM);

  let savedCount = 0;

  try {
    for (const target of TARGET_SITES) {
      const page = await context.newPage();
      try {
        if (target.html) {
          await page.setContent(target.html, { waitUntil: "domcontentloaded" });
        } else if (target.url) {
          await page.goto(target.url, { waitUntil: "domcontentloaded", timeout: 15_000 });
          await page.waitForTimeout(800);
        }

        await page.addScriptTag({ content: helperCode });
        const snapshot = await page.evaluate(() => {
          const fn = (window as unknown as { buildSnapshot?: () => unknown }).buildSnapshot;
          return fn ? fn() : null;
        });

        if (
          snapshot &&
          typeof snapshot === "object" &&
          Array.isArray((snapshot as { elements?: unknown[] }).elements) &&
          (snapshot as { elements: unknown[] }).elements.length >= 3
        ) {
          savedCount++;
          const filename = `pw_${String(savedCount).padStart(3, "0")}.json`;
          const outFile = path.join(outDir, filename);
          const payload = {
            id: filename.replace(/\.json$/, ""),
            source_name: target.name,
            ...(snapshot as Record<string, unknown>),
          };
          fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), "utf-8");
          console.log(
            `[captured] ${filename} (${target.name}) — ${(snapshot as { elements: unknown[] }).elements.length} elements`
          );
        } else {
          console.warn(`[skipped] ${target.name} — too few elements`);
        }
      } catch (err) {
        console.warn(`[skipped] ${target.name} — ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        await page.close();
      }
    }
  } finally {
    await context.close();
    await browser.close();
  }

  console.log(`\nDone! Saved ${savedCount} raw snapshots to ${outDir}`);
}

void main();
