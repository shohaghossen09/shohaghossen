"use client";

import React, { useState, useEffect } from "react";
import { X, Star, ShieldCheck, CheckCircle2, Quote, ExternalLink, Sparkles, Award, ThumbsUp, MessageSquare } from "lucide-react";

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ClientReview {
  id: string;
  client: string;
  role: string;
  company: string;
  project: string;
  category: "all" | "cybersecurity" | "creative" | "marketplace" | "saas" | "fintech";
  rating: number;
  date: string;
  quote: string;
  impactMetric: string;
  verified: boolean;
  tags: string[];
}

const CLIENT_REVIEWS: ClientReview[] = [
  {
    id: "rev-1",
    client: "Marcus Vance",
    role: "Co-Founder & CEO",
    company: "Aura Labs Inc.",
    project: "AURA AI Platform",
    category: "saas",
    rating: 5.0,
    date: "February 2026",
    quote:
      "Shohag gave our AI platform a soul. The website converted skeptical enterprise buyers into enthusiastic champions, directly driving an oversubscribed Series A funding round.",
    impactMetric: "+214% Demo Requests",
    verified: true,
    tags: ["AI SaaS", "GSAP ScrollTrigger", "Conversion Lift"],
  },
  {
    id: "rev-2",
    client: "Security Operations Lead",
    role: "SOC Infrastructure Director",
    company: "Cyber Advanced Security",
    project: "Cyber Defender AI",
    category: "cybersecurity",
    rating: 5.0,
    date: "December 2025",
    quote:
      "Cyber Defender gives our security operations team complete situational awareness with instant automated threat classification. Substantially reduced our threat triage time from hours to under 30 seconds.",
    impactMetric: "99.8% Precision",
    verified: true,
    tags: ["Threat Detection", "MITRE ATT&CK", "FastAPI + React"],
  },
  {
    id: "rev-3",
    client: "Elena Rostova",
    role: "Principal Architect",
    company: "Kinetic Studio",
    project: "KINETIC Architectural Monograph",
    category: "creative",
    rating: 5.0,
    date: "November 2025",
    quote:
      "The digital experience matches the exact physical precision we demand in our physical architecture. Won 3x Awwwards Site of the Day and generated multi-million dollar commissions for our studio.",
    impactMetric: "3x Awwwards Site of Day",
    verified: true,
    tags: ["WebGL", "Three.js", "Kinetic Motion"],
  },
  {
    id: "rev-4",
    client: "Liam Gallagher",
    role: "Co-Founder & Head of Product",
    company: "Voyarion Global Travel",
    project: "Voyarion Travel Marketplace",
    category: "marketplace",
    rating: 5.0,
    date: "October 2025",
    quote:
      "Our booking conversion skyrocketed by over 140% after launching the new marketplace. Truly world-class engineering, bulletproof security, and seamless multi-currency checkout.",
    impactMetric: "250K+ Active Travelers",
    verified: true,
    tags: ["E-Commerce Marketplace", "Stripe API", "Next.js"],
  },
  {
    id: "rev-5",
    client: "Sarah Jenkins",
    role: "VP of Growth & E-Commerce",
    company: "KDSportLyte Nutrition",
    project: "KDSportLyte DTC Storefront",
    category: "marketplace",
    rating: 5.0,
    date: "September 2025",
    quote:
      "The joyful micro-interactions, interactive flavour selector, and gamified cart drawer delivered a 164% lift in e-commerce checkout conversion. Incredibly talented developer!",
    impactMetric: "+164% Checkout Lift",
    verified: true,
    tags: ["DTC E-Commerce", "Canvas Confetti", "Conversion UX"],
  },
  {
    id: "rev-6",
    client: "Viktor Chen",
    role: "VP of Technology",
    company: "ChangeRadar Enterprise",
    project: "ChangeRadar Intelligence",
    category: "saas",
    rating: 5.0,
    date: "August 2025",
    quote:
      "The automated diff engine and real-time executive notification dashboard are rock-solid. Saved our leadership team dozens of hours every week while anticipating market shifts proactively.",
    impactMetric: "2.4M+ Events Tracked",
    verified: true,
    tags: ["Continuous Scraper", "AI LLM Diff", "Executive HUD"],
  },
  {
    id: "rev-7",
    client: "Christian Becker",
    role: "Creative Director",
    company: "SHOVELOP Digital Technology",
    project: "SHOVELOP Flagship Studio",
    category: "creative",
    rating: 5.0,
    date: "July 2025",
    quote:
      "Pixel-perfect implementation of complex GSAP scroll animations with zero frame drops. 100/100 Lighthouse performance score across all devices. One of the best developers we have ever hired.",
    impactMetric: "100/100 Lighthouse",
    verified: true,
    tags: ["Brutalist Studio", "60-120 FPS", "Creative Web"],
  },
  {
    id: "rev-8",
    client: "David Sterling",
    role: "Managing Partner",
    company: "Valence Global Capital",
    project: "Valence Liquidity OS",
    category: "fintech",
    rating: 5.0,
    date: "May 2025",
    quote:
      "Delivered institutional-grade security with consumer-grade speed. Shortened customer onboarding cycle from 14 days to under 48 hours and securely processed over $480M in quarterly transactions.",
    impactMetric: "$480M+ Processed",
    verified: true,
    tags: ["Fintech OS", "Zero-Knowledge UX", "Next.js"],
  },
  {
    id: "rev-9",
    client: "Threat Analytics Director",
    role: "Lead Machine Learning Engineer",
    company: "Threat Defender Systems",
    project: "Threat Defender ML Platform",
    category: "cybersecurity",
    rating: 5.0,
    date: "March 2025",
    quote:
      "Sub-15ms ML classification latency and seamless React dashboard. Highly technical, communicative, and delivered well ahead of schedule with 98.4% model accuracy.",
    impactMetric: "98.4% Model Accuracy",
    verified: true,
    tags: ["XGBoost ML", "Python FastAPI", "Real-Time Telemetry"],
  },
];

const CATEGORIES = [
  { id: "all", label: "All Reviews (9)" },
  { id: "saas", label: "SaaS & AI" },
  { id: "cybersecurity", label: "Cybersecurity" },
  { id: "creative", label: "Creative Tech" },
  { id: "marketplace", label: "Marketplace & DTC" },
  { id: "fintech", label: "Fintech" },
];

export const FeedbackModal: React.FC<FeedbackModalProps> = ({ isOpen, onClose }) => {
  const [selectedCategory, setSelectedCategory] = useState<string>("all");

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    if (isOpen) {
      window.addEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "hidden";
    }
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = "auto";
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const filteredReviews =
    selectedCategory === "all"
      ? CLIENT_REVIEWS
      : CLIENT_REVIEWS.filter((r) => r.category === selectedCategory);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 md:p-8 bg-stone-950/70 backdrop-blur-xl animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-3xl bg-[#f7f4ee]/95 border border-white/90 p-5 sm:p-8 md:p-10 shadow-2xl text-stone-900"
        style={{
          boxShadow: "0 30px 60px -15px rgba(28, 25, 23, 0.3), 0 0 0 1px rgba(255, 255, 255, 0.8) inset",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          onClick={onClose}
          aria-label="Close Testimonials"
          className="absolute top-5 right-5 sm:top-7 sm:right-7 p-2.5 rounded-full bg-stone-200/80 hover:bg-stone-300 text-stone-700 hover:text-stone-950 transition-all cursor-pointer shadow-sm hover:scale-105 active:scale-95"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header Section */}
        <div className="mb-6 sm:mb-8 pr-12">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full glass-card bg-amber-500/10 border border-amber-500/20 text-amber-950 text-xs font-mono font-bold mb-3 shadow-xs">
            <Sparkles className="w-3.5 h-3.5 text-amber-600 animate-spin-slow" />
            <span>VERIFIED CLIENT FEEDBACK</span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          </div>

          <h2 className="text-2xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-stone-950 uppercase leading-none mb-2">
            WHAT CLIENTS SAY
            <span className="block text-amber-800 italic font-serif lowercase text-xl sm:text-3xl lg:text-4xl mt-1">
              about working together.
            </span>
          </h2>
          <p className="text-xs sm:text-sm text-stone-600 font-normal max-w-2xl leading-relaxed">
            Real feedback from startup founders, engineering executives, and product leaders across North America, Europe, and Asia.
          </p>
        </div>

        {/* Aggregated Scorecard */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6 p-4 rounded-2xl glass-card bg-white/70 border border-white/80 shadow-md">
          <div className="text-center p-2 border-r border-stone-200/70">
            <div className="flex items-center justify-center gap-1 text-amber-500 mb-1">
              {[...Array(5)].map((_, i) => (
                <Star key={i} className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
              ))}
            </div>
            <div className="text-xl sm:text-2xl font-extrabold font-mono text-stone-950">5.0 / 5.0</div>
            <div className="text-[10px] font-mono uppercase text-stone-500 font-semibold mt-0.5">Overall Rating</div>
          </div>

          <div className="text-center p-2 border-r border-stone-200/70">
            <div className="flex items-center justify-center gap-1 text-emerald-600 mb-1">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="text-xl sm:text-2xl font-extrabold font-mono text-stone-950">100%</div>
            <div className="text-[10px] font-mono uppercase text-stone-500 font-semibold mt-0.5">Satisfaction Rate</div>
          </div>

          <div className="text-center p-2 border-r border-stone-200/70">
            <div className="flex items-center justify-center gap-1 text-amber-700 mb-1">
              <Award className="w-4 h-4" />
            </div>
            <div className="text-xl sm:text-2xl font-extrabold font-mono text-stone-950">35+</div>
            <div className="text-[10px] font-mono uppercase text-stone-500 font-semibold mt-0.5">Shipped Projects</div>
          </div>

          <div className="text-center p-2">
            <div className="flex items-center justify-center gap-1 text-indigo-600 mb-1">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div className="text-xl sm:text-2xl font-extrabold font-mono text-stone-950">100%</div>
            <div className="text-[10px] font-mono uppercase text-stone-500 font-semibold mt-0.5">On-Time Milestones</div>
          </div>
        </div>

        {/* Category Filters */}
        <div className="flex flex-wrap items-center gap-1.5 mb-6 pb-2 border-b border-stone-300/60 text-xs font-mono">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={`px-3 py-1.5 rounded-full transition-all cursor-pointer font-medium ${
                selectedCategory === cat.id
                  ? "bg-stone-950 text-white font-bold shadow-sm"
                  : "bg-white/60 hover:bg-white text-stone-700 border border-white/80"
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Reviews Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
          {filteredReviews.map((rev) => (
            <div
              key={rev.id}
              className="glass-card bg-white/80 hover:bg-white p-5 rounded-2xl border border-white/90 shadow-sm hover:shadow-lg transition-all duration-300 flex flex-col justify-between group"
            >
              <div>
                {/* Review Header */}
                <div className="flex items-center justify-between mb-3 border-b border-stone-200/60 pb-2.5">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-full bg-stone-900 text-stone-100 flex items-center justify-center font-mono text-xs font-bold shadow-xs">
                      {rev.client.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="text-xs font-extrabold text-stone-950 tracking-tight flex items-center gap-1.5">
                        <span>{rev.client}</span>
                        {rev.verified && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-mono font-semibold">
                            ✓ Verified
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-mono text-stone-500">
                        {rev.role} • {rev.company}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 text-amber-400">
                    {[...Array(5)].map((_, i) => (
                      <Star key={i} className="w-3 h-3 fill-amber-400" />
                    ))}
                  </div>
                </div>

                {/* Quote */}
                <div className="relative mb-3">
                  <Quote className="w-4 h-4 text-amber-500/40 absolute -top-1 -left-1 transform -scale-x-100 pointer-events-none" />
                  <p className="text-xs sm:text-[13px] text-stone-700 leading-relaxed italic font-serif pl-3.5">
                    &ldquo;{rev.quote}&rdquo;
                  </p>
                </div>
              </div>

              {/* Review Footer with Metrics and Tags */}
              <div className="pt-3 border-t border-stone-200/60 mt-2">
                <div className="flex items-center justify-between text-[10px] font-mono mb-2">
                  <span className="text-stone-500 uppercase tracking-wider">Project: {rev.project}</span>
                  <span className="font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                    {rev.impactMetric}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1">
                  {rev.tags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded-md bg-stone-100 text-stone-600 text-[9px] font-mono"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Bottom Modal CTA */}
        <div className="mt-8 pt-5 border-t border-stone-300/60 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs font-mono text-stone-600">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>All reviews verified from authentic client contracts &amp; deliverables</span>
          </div>

          <button
            onClick={onClose}
            className="px-5 py-2 rounded-full bg-stone-900 text-stone-100 hover:bg-stone-800 font-semibold cursor-pointer transition-colors"
          >
            Close Reviews
          </button>
        </div>
      </div>
    </div>
  );
};

