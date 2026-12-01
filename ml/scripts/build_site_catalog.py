#!/usr/bin/env python3
"""
Builds lib/site_catalog.json (with INT8 quantized embeddings matching the active
SentenceTransformer model) and lib/tranco_top50k.json for offline site lookup
and domain trust checks.
"""

import argparse
import csv
import io
import json
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
import numpy as np
from sentence_transformers import SentenceTransformer

WEIGHTS_PATH = Path("lib/ranker_weights.json")
CATALOG_OUT = Path("lib/site_catalog.json")
TRANCO_OUT = Path("lib/tranco_top50k.json")

ST_MODEL_MAP = {
    "Xenova/all-MiniLM-L6-v2": "sentence-transformers/all-MiniLM-L6-v2",
    "Xenova/multilingual-e5-small": "intfloat/multilingual-e5-small",
    "Xenova/bge-small-en-v1.5": "BAAI/bge-small-en-v1.5",
}

TRANCO_ZIP_URL = "https://tranco-list.eu/top-1m.csv.zip"
WIKIDATA_SPARQL_URL = "https://query.wikidata.org/sparql"

# Curated verified catalog spanning Indian & global gov portals, transit, banking, education, tech, travel, and shopping.
SEED_SITES = [
    # Indian Government, Identity, Civic & Tax
    {
        "domain": "india.gov.in",
        "url": "https://www.india.gov.in",
        "title": "National Portal of India",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["indian government services portal citizen directory ministries schemes"],
    },
    {
        "domain": "igod.gov.in",
        "url": "https://igod.gov.in",
        "title": "Integrated Government Online Directory (IGOD)",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["official indian government websites directory central state ministries"],
    },
    {
        "domain": "uidai.gov.in",
        "url": "https://uidai.gov.in",
        "title": "UIDAI — Aadhaar Portal",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["aadhaar card update address download e-aadhaar pvc card status uidai"],
    },
    {
        "domain": "myaadhaar.uidai.gov.in",
        "url": "https://myaadhaar.uidai.gov.in",
        "title": "myAadhaar Self-Service Portal",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["download aadhaar update address lock biometrics pvc card check status"],
    },
    {
        "domain": "incometax.gov.in",
        "url": "https://www.incometax.gov.in",
        "title": "Income Tax e-Filing Portal",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["file income tax return itr link pan aadhaar instant e-pan verify refund"],
    },
    {
        "domain": "gst.gov.in",
        "url": "https://www.gst.gov.in",
        "title": "Goods and Services Tax (GST) Portal",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["gst registration file gstr return verify gstin tax invoice"],
    },
    {
        "domain": "epfindia.gov.in",
        "url": "https://www.epfindia.gov.in",
        "title": "EPFO — Employees' Provident Fund Organisation",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["epf pf passbook balance withdraw claim uan activation kyc update"],
    },
    {
        "domain": "unifiedportal-mem.epfindia.gov.in",
        "url": "https://unifiedportal-mem.epfindia.gov.in/memberinterface/",
        "title": "EPFO Member e-Sewa Portal",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["epfo member login uan pf claim withdrawal kyc passbook"],
    },
    {
        "domain": "passportindia.gov.in",
        "url": "https://www.passportindia.gov.in",
        "title": "Passport Seva — Ministry of External Affairs",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["apply passport renewal police clearance pcc book appointment track status"],
    },
    {
        "domain": "parivahan.gov.in",
        "url": "https://parivahan.gov.in",
        "title": "Parivahan Sewa — Ministry of Road Transport",
        "category": "transport",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["renew driving licence learner licence vehicle rc transfer challan payment sarathi vahan"],
    },
    {
        "domain": "sarathi.parivahan.gov.in",
        "url": "https://sarathi.parivahan.gov.in",
        "title": "Sarathi Parivahan — Driving Licence Services",
        "category": "transport",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["apply driving licence ll dl renewal duplicate dl address change slot booking"],
    },
    {
        "domain": "echallan.parivahan.gov.in",
        "url": "https://echallan.parivahan.gov.in",
        "title": "eChallan — Digital Traffic Enforcement",
        "category": "transport",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["pay traffic challan check pending fine vehicle number"],
    },
    {
        "domain": "voters.eci.gov.in",
        "url": "https://voters.eci.gov.in",
        "title": "Voters' Service Portal — Election Commission of India",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["voter id registration download e-epic search electoral roll correction"],
    },
    {
        "domain": "digilocker.gov.in",
        "url": "https://www.digilocker.gov.in",
        "title": "DigiLocker — Digital Document Wallet",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["download marksheet driving licence pan aadhaar digital certificates"],
    },
    {
        "domain": "web.umang.gov.in",
        "url": "https://web.umang.gov.in",
        "title": "UMANG — Unified Mobile Application for New-age Governance",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["umang government services epfo gas booking scholarship utility bills"],
    },
    {
        "domain": "sevasindhu.karnataka.gov.in",
        "url": "https://sevasindhu.karnataka.gov.in",
        "title": "Seva Sindhu — Karnataka Government Portal",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["karnataka bus pass bmtc gruha jyothi shakti smart card caste income certificate"],
    },
    {
        "domain": "mybmtc.karnataka.gov.in",
        "url": "https://mybmtc.karnataka.gov.in",
        "title": "BMTC — Bengaluru Metropolitan Transport Corporation",
        "category": "transport",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["bmtc bus pass student pass monthly pass bangalore bus route timings"],
    },
    {
        "domain": "ksrtc.in",
        "url": "https://ksrtc.in",
        "title": "KSRTC — Karnataka State Road Transport",
        "category": "transport",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["book karnataka bus ticket ksrtc bangalore mysore mangalore bus reservation"],
    },
    {
        "domain": "irctc.co.in",
        "url": "https://www.irctc.co.in",
        "title": "IRCTC — Indian Railway Catering & Tourism",
        "category": "transport",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["book train ticket tatkal reservation pnr train search indian railways"],
    },
    {
        "domain": "indianrail.gov.in",
        "url": "https://www.indianrail.gov.in",
        "title": "Indian Railways Passenger Enquiry",
        "category": "transport",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["check pnr status seat availability train schedule running status"],
    },
    {
        "domain": "scholarships.gov.in",
        "url": "https://scholarships.gov.in",
        "title": "National Scholarship Portal (NSP)",
        "category": "education",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["apply student scholarship central state merit renewal"],
    },
    {
        "domain": "cybercrime.gov.in",
        "url": "https://cybercrime.gov.in",
        "title": "National Cyber Crime Reporting Portal",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["report cyber fraud online scam financial fraud complaint"],
    },
    {
        "domain": "consumerhelpline.gov.in",
        "url": "https://consumerhelpline.gov.in",
        "title": "National Consumer Helpline",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["file consumer complaint refund dispute grievance"],
    },
    {
        "domain": "mca.gov.in",
        "url": "https://www.mca.gov.in",
        "title": "Ministry of Corporate Affairs (MCA)",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["company registration din llp filing corporate compliance"],
    },
    {
        "domain": "onlineservices.nsdl.com",
        "url": "https://www.onlineservices.nsdl.com",
        "title": "Protean (NSDL) PAN Services",
        "category": "government",
        "trust_tier": "ESTABLISHED",
        "tags": ["apply new pan card pan correction reprint e-pan"],
    },
    {
        "domain": "cbse.gov.in",
        "url": "https://www.cbse.gov.in",
        "title": "CBSE — Central Board of Secondary Education",
        "category": "education",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["cbse board exam results syllabus admit card sample papers"],
    },
    {
        "domain": "nta.ac.in",
        "url": "https://www.nta.ac.in",
        "title": "National Testing Agency (NTA)",
        "category": "education",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["jee main neet cuet ugc net admit card exam application"],
    },
    {
        "domain": "ncs.gov.in",
        "url": "https://www.ncs.gov.in",
        "title": "National Career Service",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["government jobs career portal resume employment exchange"],
    },
    {
        "domain": "eshram.gov.in",
        "url": "https://eshram.gov.in",
        "title": "e-Shram Portal",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["eshram card registration unorganised worker social security"],
    },
    {
        "domain": "pmkisan.gov.in",
        "url": "https://pmkisan.gov.in",
        "title": "PM-KISAN Samman Nidhi",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["pm kisan beneficiary status ekyc farmer installment"],
    },
    # Global Government Services (US, UK, CA, AU, EU)
    {
        "domain": "usa.gov",
        "url": "https://www.usa.gov",
        "title": "USAGov — Official U.S. Government Portal",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["us government benefits federal agencies passport unclaimed money taxes"],
    },
    {
        "domain": "irs.gov",
        "url": "https://www.irs.gov",
        "title": "IRS — Internal Revenue Service",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["file federal tax return refund status ein w2 transcript"],
    },
    {
        "domain": "ssa.gov",
        "url": "https://www.ssa.gov",
        "title": "Social Security Administration",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["social security card replacement retirement benefits medicare"],
    },
    {
        "domain": "studentaid.gov",
        "url": "https://studentaid.gov",
        "title": "Federal Student Aid (FAFSA)",
        "category": "education",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["complete fafsa student loan grants repayment financial aid"],
    },
    {
        "domain": "travel.state.gov",
        "url": "https://travel.state.gov",
        "title": "U.S. Department of State — Passports & Visas",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["us passport renewal visa application travel advisory"],
    },
    {
        "domain": "uscis.gov",
        "url": "https://www.uscis.gov",
        "title": "USCIS — U.S. Citizenship and Immigration",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["check immigration case status green card citizenship h1b visa"],
    },
    {
        "domain": "healthcare.gov",
        "url": "https://www.healthcare.gov",
        "title": "HealthCare.gov Marketplace",
        "category": "healthcare",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["health insurance enrollment marketplace plans aca"],
    },
    {
        "domain": "dmv.ca.gov",
        "url": "https://www.dmv.ca.gov",
        "title": "California DMV",
        "category": "transport",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["renew driver license vehicle registration real id appointment"],
    },
    {
        "domain": "gov.uk",
        "url": "https://www.gov.uk",
        "title": "GOV.UK — UK Government Services",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["uk passport driving licence mot tax universal credit visas benefits"],
    },
    {
        "domain": "nhs.uk",
        "url": "https://www.nhs.uk",
        "title": "NHS — National Health Service",
        "category": "healthcare",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["uk doctor gp appointment prescriptions health symptoms"],
    },
    {
        "domain": "canada.ca",
        "url": "https://www.canada.ca",
        "title": "Government of Canada",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["canada immigration cra taxes passport employment insurance"],
    },
    {
        "domain": "my.gov.au",
        "url": "https://my.gov.au",
        "title": "myGov Australia",
        "category": "government",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["australia ato medicare centrelink government services"],
    },
    # Banking, Payments & Finance
    {
        "domain": "onlinesbi.sbi",
        "url": "https://www.onlinesbi.sbi",
        "title": "State Bank of India — OnlineSBI",
        "category": "finance",
        "trust_tier": "ESTABLISHED",
        "tags": ["sbi internet banking netbanking account statement fund transfer"],
    },
    {
        "domain": "hdfcbank.com",
        "url": "https://www.hdfcbank.com",
        "title": "HDFC Bank",
        "category": "finance",
        "trust_tier": "ESTABLISHED",
        "tags": ["hdfc netbanking credit card bill pay personal loan account"],
    },
    {
        "domain": "icicibank.com",
        "url": "https://www.icicibank.com",
        "title": "ICICI Bank",
        "category": "finance",
        "trust_tier": "ESTABLISHED",
        "tags": ["icici internet banking imobile credit card fastag"],
    },
    {
        "domain": "axisbank.com",
        "url": "https://www.axisbank.com",
        "title": "Axis Bank",
        "category": "finance",
        "trust_tier": "ESTABLISHED",
        "tags": ["axis bank net banking credit card fastag loan"],
    },
    {
        "domain": "paypal.com",
        "url": "https://www.paypal.com",
        "title": "PayPal",
        "category": "finance",
        "trust_tier": "ESTABLISHED",
        "tags": ["send money online payment invoice buyer protection"],
    },
    {
        "domain": "stripe.com",
        "url": "https://stripe.com",
        "title": "Stripe",
        "category": "finance",
        "trust_tier": "ESTABLISHED",
        "tags": ["online payments checkout api billing dashboard"],
    },
    {
        "domain": "razorpay.com",
        "url": "https://razorpay.com",
        "title": "Razorpay",
        "category": "finance",
        "trust_tier": "ESTABLISHED",
        "tags": ["upi payment gateway business payout invoice link"],
    },
    {
        "domain": "zerodha.com",
        "url": "https://zerodha.com",
        "title": "Zerodha — Stock Trading & Investments",
        "category": "finance",
        "trust_tier": "ESTABLISHED",
        "tags": ["kite demat account stocks mutual funds coin trading"],
    },
    {
        "domain": "groww.in",
        "url": "https://groww.in",
        "title": "Groww — Mutual Funds & Stocks",
        "category": "finance",
        "trust_tier": "ESTABLISHED",
        "tags": ["invest mutual funds sip stocks demat ipo"],
    },
    # Developer, Docs, Knowledge & Education
    {
        "domain": "github.com",
        "url": "https://github.com",
        "title": "GitHub",
        "category": "developer",
        "trust_tier": "ESTABLISHED",
        "tags": ["git code repository pull request issues open source actions"],
    },
    {
        "domain": "gitlab.com",
        "url": "https://gitlab.com",
        "title": "GitLab",
        "category": "developer",
        "trust_tier": "ESTABLISHED",
        "tags": ["git repository ci cd pipelines devops merge requests"],
    },
    {
        "domain": "stackoverflow.com",
        "url": "https://stackoverflow.com",
        "title": "Stack Overflow",
        "category": "developer",
        "trust_tier": "ESTABLISHED",
        "tags": ["programming questions debugging code errors answers"],
    },
    {
        "domain": "developer.mozilla.org",
        "url": "https://developer.mozilla.org",
        "title": "MDN Web Docs",
        "category": "developer",
        "trust_tier": "ESTABLISHED",
        "tags": ["html css javascript web api browser documentation"],
    },
    {
        "domain": "docs.python.org",
        "url": "https://docs.python.org",
        "title": "Python Documentation",
        "category": "developer",
        "trust_tier": "ESTABLISHED",
        "tags": ["python standard library tutorial reference documentation"],
    },
    {
        "domain": "npmjs.com",
        "url": "https://www.npmjs.com",
        "title": "npm Registry",
        "category": "developer",
        "trust_tier": "ESTABLISHED",
        "tags": ["javascript typescript packages node modules search"],
    },
    {
        "domain": "pypi.org",
        "url": "https://pypi.org",
        "title": "PyPI — Python Package Index",
        "category": "developer",
        "trust_tier": "ESTABLISHED",
        "tags": ["pip install python packages libraries wheel"],
    },
    {
        "domain": "cloudflare.com",
        "url": "https://www.cloudflare.com",
        "title": "Cloudflare",
        "category": "developer",
        "trust_tier": "ESTABLISHED",
        "tags": ["dns workers cdn ssl domain security dashboard"],
    },
    {
        "domain": "vercel.com",
        "url": "https://vercel.com",
        "title": "Vercel",
        "category": "developer",
        "trust_tier": "ESTABLISHED",
        "tags": ["deploy nextjs frontend web hosting serverless"],
    },
    {
        "domain": "wikipedia.org",
        "url": "https://en.wikipedia.org",
        "title": "Wikipedia",
        "category": "knowledge",
        "trust_tier": "ESTABLISHED",
        "tags": ["encyclopedia articles biography history science definitions"],
    },
    {
        "domain": "archive.org",
        "url": "https://archive.org",
        "title": "Internet Archive",
        "category": "knowledge",
        "trust_tier": "ESTABLISHED",
        "tags": ["wayback machine books historical web pages archive"],
    },
    {
        "domain": "coursera.org",
        "url": "https://www.coursera.org",
        "title": "Coursera",
        "category": "education",
        "trust_tier": "ESTABLISHED",
        "tags": ["online courses certificates degrees machine learning programming"],
    },
    {
        "domain": "khanacademy.org",
        "url": "https://www.khanacademy.org",
        "title": "Khan Academy",
        "category": "education",
        "trust_tier": "ESTABLISHED",
        "tags": ["free math science history school lessons practice"],
    },
    {
        "domain": "mit.edu",
        "url": "https://web.mit.edu",
        "title": "MIT",
        "category": "education",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["massachusetts institute of technology admissions opencourseware"],
    },
    {
        "domain": "stanford.edu",
        "url": "https://www.stanford.edu",
        "title": "Stanford University",
        "category": "education",
        "trust_tier": "VERIFIED_OFFICIAL",
        "tags": ["stanford university admissions research courses"],
    },
    # Productivity, Email, Cloud & Collaboration
    {
        "domain": "mail.google.com",
        "url": "https://mail.google.com",
        "title": "Gmail",
        "category": "productivity",
        "trust_tier": "ESTABLISHED",
        "tags": ["check email inbox compose send mail gmail"],
    },
    {
        "domain": "drive.google.com",
        "url": "https://drive.google.com",
        "title": "Google Drive",
        "category": "productivity",
        "trust_tier": "ESTABLISHED",
        "tags": ["cloud storage upload share files folders google drive"],
    },
    {
        "domain": "docs.google.com",
        "url": "https://docs.google.com",
        "title": "Google Docs",
        "category": "productivity",
        "trust_tier": "ESTABLISHED",
        "tags": ["create document resume essay edit share google docs"],
    },
    {
        "domain": "calendar.google.com",
        "url": "https://calendar.google.com",
        "title": "Google Calendar",
        "category": "productivity",
        "trust_tier": "ESTABLISHED",
        "tags": ["schedule meeting event reminder calendar"],
    },
    {
        "domain": "maps.google.com",
        "url": "https://maps.google.com",
        "title": "Google Maps",
        "category": "travel",
        "trust_tier": "ESTABLISHED",
        "tags": ["directions navigation route distance nearby places traffic"],
    },
    {
        "domain": "translate.google.com",
        "url": "https://translate.google.com",
        "title": "Google Translate",
        "category": "productivity",
        "trust_tier": "ESTABLISHED",
        "tags": ["translate language hindi kannada tamil english text"],
    },
    {
        "domain": "outlook.live.com",
        "url": "https://outlook.live.com",
        "title": "Microsoft Outlook",
        "category": "productivity",
        "trust_tier": "ESTABLISHED",
        "tags": ["microsoft email inbox calendar hotmail outlook"],
    },
    {
        "domain": "notion.so",
        "url": "https://www.notion.so",
        "title": "Notion",
        "category": "productivity",
        "trust_tier": "ESTABLISHED",
        "tags": ["notes wiki project tracker workspace tasks"],
    },
    {
        "domain": "figma.com",
        "url": "https://www.figma.com",
        "title": "Figma",
        "category": "productivity",
        "trust_tier": "ESTABLISHED",
        "tags": ["ui design prototype wireframe vector editor"],
    },
    {
        "domain": "zoom.us",
        "url": "https://zoom.us",
        "title": "Zoom",
        "category": "productivity",
        "trust_tier": "ESTABLISHED",
        "tags": ["join video meeting webinar schedule call"],
    },
    {
        "domain": "linkedin.com",
        "url": "https://www.linkedin.com",
        "title": "LinkedIn",
        "category": "careers",
        "trust_tier": "ESTABLISHED",
        "tags": ["job search networking profile resume apply jobs"],
    },
    {
        "domain": "naukri.com",
        "url": "https://www.naukri.com",
        "title": "Naukri.com",
        "category": "careers",
        "trust_tier": "ESTABLISHED",
        "tags": ["india job search upload resume apply vacancies"],
    },
    # E-commerce, Food, Travel & Media
    {
        "domain": "amazon.in",
        "url": "https://www.amazon.in",
        "title": "Amazon India",
        "category": "shopping",
        "trust_tier": "ESTABLISHED",
        "tags": ["online shopping buy electronics books groceries track order prime"],
    },
    {
        "domain": "amazon.com",
        "url": "https://www.amazon.com",
        "title": "Amazon",
        "category": "shopping",
        "trust_tier": "ESTABLISHED",
        "tags": ["buy products online shopping track order returns"],
    },
    {
        "domain": "flipkart.com",
        "url": "https://www.flipkart.com",
        "title": "Flipkart",
        "category": "shopping",
        "trust_tier": "ESTABLISHED",
        "tags": ["shop phones electronics clothing india delivery orders"],
    },
    {
        "domain": "bigbasket.com",
        "url": "https://www.bigbasket.com",
        "title": "bigbasket",
        "category": "shopping",
        "trust_tier": "ESTABLISHED",
        "tags": ["order groceries vegetables fruits milk delivery"],
    },
    {
        "domain": "zomato.com",
        "url": "https://www.zomato.com",
        "title": "Zomato",
        "category": "food",
        "trust_tier": "ESTABLISHED",
        "tags": ["order food online restaurant delivery reviews dining"],
    },
    {
        "domain": "swiggy.com",
        "url": "https://www.swiggy.com",
        "title": "Swiggy",
        "category": "food",
        "trust_tier": "ESTABLISHED",
        "tags": ["food delivery instamart groceries order restaurant"],
    },
    {
        "domain": "bookmyshow.com",
        "url": "https://in.bookmyshow.com",
        "title": "BookMyShow",
        "category": "entertainment",
        "trust_tier": "ESTABLISHED",
        "tags": ["book movie tickets concerts events theatre showtimes"],
    },
    {
        "domain": "redbus.in",
        "url": "https://www.redbus.in",
        "title": "redBus",
        "category": "travel",
        "trust_tier": "ESTABLISHED",
        "tags": ["book intercity bus tickets sleeper ac bus seats"],
    },
    {
        "domain": "makemytrip.com",
        "url": "https://www.makemytrip.com",
        "title": "MakeMyTrip",
        "category": "travel",
        "trust_tier": "ESTABLISHED",
        "tags": ["book flights hotels holiday packages train bus"],
    },
    {
        "domain": "goindigo.in",
        "url": "https://www.goindigo.in",
        "title": "IndiGo Airlines",
        "category": "travel",
        "trust_tier": "ESTABLISHED",
        "tags": ["book flight ticket web check in boarding pass flight status"],
    },
    {
        "domain": "airindia.com",
        "url": "https://www.airindia.com",
        "title": "Air India",
        "category": "travel",
        "trust_tier": "ESTABLISHED",
        "tags": ["book international domestic flights check in manage booking"],
    },
    {
        "domain": "booking.com",
        "url": "https://www.booking.com",
        "title": "Booking.com",
        "category": "travel",
        "trust_tier": "ESTABLISHED",
        "tags": ["book hotel room resort apartment accommodation"],
    },
    {
        "domain": "airbnb.com",
        "url": "https://www.airbnb.com",
        "title": "Airbnb",
        "category": "travel",
        "trust_tier": "ESTABLISHED",
        "tags": ["book vacation rental homestay apartment stay"],
    },
    {
        "domain": "youtube.com",
        "url": "https://www.youtube.com",
        "title": "YouTube",
        "category": "media",
        "trust_tier": "ESTABLISHED",
        "tags": ["watch videos tutorials music channels livestream"],
    },
    {
        "domain": "spotify.com",
        "url": "https://open.spotify.com",
        "title": "Spotify",
        "category": "media",
        "trust_tier": "ESTABLISHED",
        "tags": ["listen music playlists podcasts audio streaming"],
    },
    {
        "domain": "netflix.com",
        "url": "https://www.netflix.com",
        "title": "Netflix",
        "category": "media",
        "trust_tier": "ESTABLISHED",
        "tags": ["watch movies tv series streaming subscription"],
    },
    {
        "domain": "support.apple.com",
        "url": "https://support.apple.com",
        "title": "Apple Support",
        "category": "support",
        "trust_tier": "ESTABLISHED",
        "tags": ["iphone macbook ipad warranty repair apple id help"],
    },
    {
        "domain": "support.microsoft.com",
        "url": "https://support.microsoft.com",
        "title": "Microsoft Support",
        "category": "support",
        "trust_tier": "ESTABLISHED",
        "tags": ["windows office xbox account recovery troubleshooting"],
    },
]


def load_active_model_config() -> tuple[str, str]:
    if WEIGHTS_PATH.exists():
        data = json.loads(WEIGHTS_PATH.read_text(encoding="utf-8"))
        onnx_id = data.get("model_id", "Xenova/all-MiniLM-L6-v2")
        passage_prefix = data.get("passage_prefix", "")
        st_id = ST_MODEL_MAP.get(onnx_id, "sentence-transformers/all-MiniLM-L6-v2")
        return st_id, passage_prefix
    return "sentence-transformers/all-MiniLM-L6-v2", ""


def quantize_int8(vec: np.ndarray) -> tuple[list[int], float]:
    max_abs = float(np.max(np.abs(vec)))
    if max_abs <= 1e-12:
        return [0] * len(vec), 1.0
    scale = max_abs / 127.0
    q = np.clip(np.round(vec / scale), -127, 127).astype(int)
    return q.tolist(), round(scale, 8)


def fetch_wikidata_p856(limit: int = 80) -> list[dict]:
    query = f"""
    SELECT DISTINCT ?itemLabel ?website WHERE {{
      VALUES ?type {{ wd:Q327333 wd:Q178790 wd:Q3918 }}
      ?item wdt:P31 ?type ;
            wdt:P856 ?website .
      SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
    }}
    LIMIT {limit}
    """
    req = urllib.request.Request(
        WIKIDATA_SPARQL_URL + "?format=json&query=" + urllib.parse.quote(query),
        headers={"User-Agent": "PointWiseCatalogBuilder/0.2"},
    )
    entries: list[dict] = []
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        for row in data.get("results", {}).get("bindings", []):
            url = row.get("website", {}).get("value", "").strip()
            title = row.get("itemLabel", {}).get("value", "").strip()
            if not url.startswith("https://") or not title:
                continue
            host = urllib.parse.urlparse(url).hostname or ""
            host = host.lower().removeprefix("www.")
            if not host or "." not in host:
                continue
            tier = (
                "VERIFIED_OFFICIAL"
                if host.endswith((".gov", ".gov.in", ".nic.in", ".gov.uk", ".edu", ".ac.in"))
                else "ESTABLISHED"
            )
            entries.append({
                "domain": host,
                "url": url.rstrip("/"),
                "title": title,
                "category": "public_institution",
                "trust_tier": tier,
                "tags": [f"official website {title.lower()}"],
            })
    return entries


def build_tranco_list(seed_domains: list[str], limit: int = 50000, fetch_remote: bool = True) -> list[str]:
    domains: list[str] = []
    seen: set[str] = set()

    if fetch_remote:
        try:
            print(f"Downloading Tranco top list from {TRANCO_ZIP_URL}...")
            req = urllib.request.Request(TRANCO_ZIP_URL, headers={"User-Agent": "PointWise/0.2"})
            with urllib.request.urlopen(req, timeout=25) as resp:
                raw_zip = resp.read()
            with zipfile.ZipFile(io.BytesIO(raw_zip)) as zf:
                csv_name = zf.namelist()[0]
                with zf.open(csv_name) as f:
                    reader = csv.reader(io.TextIOWrapper(f, encoding="utf-8"))
                    for row in reader:
                        if len(row) < 2:
                            continue
                        dom = row[1].strip().lower()
                        if dom and dom not in seen:
                            seen.add(dom)
                            domains.append(dom)
                        if len(domains) >= limit:
                            break
            print(f"Fetched {len(domains)} Tranco domains.")
        except Exception as err:
            print(f"[warn] Could not fetch Tranco list ({err}); falling back to seed domains.")

    for dom in seed_domains:
        d = dom.lower().removeprefix("www.")
        if d and d not in seen:
            seen.add(d)
            domains.append(d)

    return domains


def main():
    parser = argparse.ArgumentParser(description="Build PointWise site catalog & Tranco 50K JSON")
    parser.add_argument("--no-remote", action="store_true", help="Skip downloading Tranco/Wikidata")
    parser.add_argument("--tranco-limit", type=int, default=50000)
    args = parser.parse_args()

    sites = list(SEED_SITES)
    seen_domains = {s["domain"].lower() for s in sites}

    if not args.no_remote:
        try:
            wd_sites = fetch_wikidata_p856(limit=80)
            added = 0
            for item in wd_sites:
                if item["domain"] not in seen_domains:
                    seen_domains.add(item["domain"])
                    sites.append(item)
                    added += 1
            print(f"Added {added} verified institutions from Wikidata P856.")
        except Exception as err:
            print(f"[warn] Skipping Wikidata P856 fetch: {err}")

    st_model_id, passage_prefix = load_active_model_config()
    print(f"Encoding {len(sites)} catalog sites with {st_model_id}...")
    encoder = SentenceTransformer(st_model_id, device="cpu", local_files_only=args.no_remote)

    texts = [
        f"{passage_prefix}{s['title']} | {s['category']} | {' '.join(s['tags'])}"
        for s in sites
    ]
    embeddings = encoder.encode(texts, batch_size=32, normalize_embeddings=True, show_progress_bar=False)

    catalog_entries = []
    for site, vec in zip(sites, embeddings):
        q_vec, scale = quantize_int8(vec)
        catalog_entries.append({
            "domain": site["domain"],
            "url": site["url"],
            "title": site["title"],
            "category": site["category"],
            "trust_tier": site["trust_tier"],
            "tags": site["tags"],
            "embedding_scale": scale,
            "embedding": q_vec,
        })

    CATALOG_OUT.parent.mkdir(parents=True, exist_ok=True)
    CATALOG_OUT.write_text(
        json.dumps(catalog_entries, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Wrote {len(catalog_entries)} entries -> {CATALOG_OUT} ({CATALOG_OUT.stat().st_size / 1024:.1f} KB)")

    tranco_domains = build_tranco_list(
        [s["domain"] for s in sites],
        limit=args.tranco_limit,
        fetch_remote=not args.no_remote,
    )
    TRANCO_OUT.write_text(
        json.dumps(tranco_domains, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Wrote {len(tranco_domains)} domains -> {TRANCO_OUT} ({TRANCO_OUT.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
