"use client";

import React, { useState, useEffect, useRef } from "react";
import { X, Send, CheckCircle2, Sparkles, Mail } from "lucide-react";
import { PERSONAL_INFO } from "@/data/portfolioData";

interface ContactModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SERVICE_OPTIONS = [
  "Web Design & Art Direction",
  "Creative Dev & GSAP",
  "High-Converting Landing Page",
  "UI/UX Design Systems",
  "Full Digital Flagship Rebuild",
];

const BUDGET_OPTIONS = [
  "Under $10k",
  "$10k – $25k",
  "$25k – $50k",
  "$50k – $100k",
  "$100k+",
];

export const ContactModal: React.FC<ContactModalProps> = ({ isOpen, onClose }) => {
  const [selectedService, setSelectedService] = useState(SERVICE_OPTIONS[0]);
  const [selectedBudget, setSelectedBudget] = useState(BUDGET_OPTIONS[0]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [trap, setTrap] = useState(""); // honeypot: real visitors never see or fill this
  const openedAt = useRef(0);

  useEffect(() => {
    if (isOpen) openedAt.current = Date.now();
  }, [isOpen]);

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    setError("");
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          message,
          service: selectedService,
          budget: selectedBudget,
          website: trap,
          elapsed: Date.now() - openedAt.current,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (res.ok && data.success) {
        setIsSubmitted(true);
      } else {
        setError(data.error || "Your message could not be sent. Please use the direct email link instead.");
      }
    } catch {
      setError("Network problem: your message was not sent. Please check your connection or use the direct email link.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-stone-900/60 backdrop-blur-md animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative w-full max-w-2xl max-h-[92vh] max-h-[92dvh] overflow-y-auto overscroll-contain rounded-3xl bg-stone-50 border border-white/80 p-6 sm:p-8 md:p-10 shadow-2xl text-stone-900"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          aria-label="Close Contact Dialog"
          className="absolute top-4 right-4 sm:top-6 sm:right-6 p-2.5 sm:p-2 rounded-full bg-stone-200/70 hover:bg-stone-300 text-stone-700 hover:text-stone-950 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        {isSubmitted ? (
          <div className="py-12 text-center flex flex-col items-center">
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mb-5 animate-bounce">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-2xl font-bold text-stone-950 mb-2">
              Inquiry Dispatched
            </h3>
            <p className="text-stone-600 max-w-md mx-auto mb-8 text-sm">
              Thank you, {name || "there"}. Your project brief has been sent. Expect a personal reply within 24 hours.
            </p>
            <button
              onClick={() => {
                setIsSubmitted(false);
                onClose();
              }}
              className="px-6 py-2.5 rounded-full bg-stone-900 text-stone-100 hover:bg-stone-800 text-xs font-semibold tracking-wide transition-all shadow-md cursor-pointer"
            >
              CLOSE
            </button>
          </div>
        ) : (
          <div>
            <div className="flex items-center gap-2 text-xs font-mono text-amber-800 uppercase tracking-widest mb-2 font-semibold">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Initiate Collaboration</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-stone-950 mb-2">
              Let's build something unforgettable.
            </h2>
            <p className="text-sm text-stone-600 mb-6">
              Currently accepting 2 new flagship client engagements for Q4.
            </p>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-mono uppercase tracking-wider text-stone-700 mb-1.5 font-medium">
                  Primary Scope
                </label>
                <div className="flex flex-wrap gap-2">
                  {SERVICE_OPTIONS.map((svc) => (
                    <button
                      type="button"
                      key={svc}
                      onClick={() => setSelectedService(svc)}
                      className={`px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer ${
                        selectedService === svc
                          ? "bg-stone-900 text-white shadow-sm"
                          : "bg-stone-200/70 text-stone-700 hover:bg-stone-300"
                      }`}
                    >
                      {svc}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono uppercase tracking-wider text-stone-700 mb-1.5 font-medium">
                  Estimated Investment
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                  {BUDGET_OPTIONS.map((b) => (
                    <button
                      type="button"
                      key={b}
                      onClick={() => setSelectedBudget(b)}
                      className={`px-2.5 py-2 rounded-xl text-xs font-mono font-medium transition-all cursor-pointer text-center ${
                        selectedBudget === b
                          ? "bg-amber-600 text-white shadow-sm ring-2 ring-amber-400/50"
                          : "bg-stone-200/70 text-stone-700 hover:bg-stone-300"
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-mono uppercase tracking-wider text-stone-700 mb-1.5 font-medium">
                    Your Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    autoComplete="name"
                    placeholder="e.g. Maya Lin"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-4 py-3 sm:py-2.5 rounded-xl bg-white border border-stone-300 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-stone-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-mono uppercase tracking-wider text-stone-700 mb-1.5 font-medium">
                    Work Email
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={254}
                    autoComplete="email"
                    inputMode="email"
                    placeholder="maya@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-4 py-3 sm:py-2.5 rounded-xl bg-white border border-stone-300 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-stone-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono uppercase tracking-wider text-stone-700 mb-1.5 font-medium">
                  Project Brief & Objectives
                </label>
                <textarea
                  rows={4}
                  required
                  minLength={5}
                  maxLength={5000}
                  placeholder="Tell me about your product, timeline, and goals..."
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full px-4 py-3 sm:py-2.5 rounded-xl bg-white border border-stone-300 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-stone-900 resize-none"
                />
              </div>

              {/* honeypot: hidden from people and screen readers, bots fill it in */}
              <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}>
                <label>
                  Website
                  <input type="text" name="website" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
                </label>
              </div>

              {error && (
                <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
                  {error}
                </p>
              )}

              <div className="pt-2 flex items-center justify-between gap-4">
                <a
                  href={`mailto:${PERSONAL_INFO.email}`}
                  className="text-xs font-mono text-stone-500 hover:text-stone-900 flex items-center gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Direct email</span>
                </a>

                <button
                  type="submit"
                  disabled={sending}
                  className="flex items-center gap-2 px-6 py-3 sm:py-2.5 rounded-full bg-stone-900 text-stone-100 hover:bg-stone-800 disabled:opacity-60 disabled:cursor-wait text-xs font-semibold tracking-wide transition-all shadow-md hover:shadow-lg cursor-pointer"
                >
                  <span>{sending ? "SENDING…" : "TRANSMIT BRIEF"}</span>
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
