"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Award, Monitor, ExternalLink, Sparkles, Layers } from "lucide-react";
import { ALL_PROJECTS } from "@/data/projectsData";
import { Project } from "@/types/portfolio";

interface WorkSectionProps {
  progress: number; // 0.0 to 1.0 overall progress
  onSelectProject: (project: Project) => void;
}

export const WorkSection: React.FC<WorkSectionProps> = ({
  progress,
  onSelectProject,
}) => {
  // Active range: 0.48 to 0.66
  let opacity = 0;
  if (progress >= 0.47 && progress <= 0.67) {
    if (progress < 0.51) {
      opacity = (progress - 0.47) / 0.04;
    } else if (progress > 0.63) {
      opacity = 1 - (progress - 0.63) / 0.04;
    } else {
      opacity = 1;
    }
  }

  const workRange = 0.66 - 0.48;
  const localProg = Math.max(0, Math.min(0.999, (progress - 0.48) / workRange));
  const activeIndex = Math.min(ALL_PROJECTS.length - 1, Math.floor(localProg * ALL_PROJECTS.length));
  const activeProject = ALL_PROJECTS[activeIndex];

  const [manualIndex, setManualIndex] = useState<number | null>(null);
  const currentProject = manualIndex !== null ? ALL_PROJECTS[manualIndex] : activeProject;
  const currentIndex = manualIndex !== null ? manualIndex : activeIndex;

  if (opacity <= 0.01) return null;

  const isLeft = currentIndex % 2 === 0;

  return (
    <section
      className="fixed inset-0 pointer-events-none flex flex-col justify-between px-4 sm:px-8 md:px-12 xl:px-16 pt-20 sm:pt-24 lg:pt-24 pb-28 sm:pb-24 z-20 transition-opacity duration-300"
      style={{ opacity }}
    >
      <div className="w-full flex flex-col justify-between h-full">
        {/* Top Header & Indicator Tabs */}
        <div className="flex flex-col md:flex-row items-center justify-between gap-3 pointer-events-auto">
          <div>
            <h2 className="text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-stone-950 uppercase leading-none">
              BUILT TO MAKE AN
              <span className="text-amber-800 italic font-serif lowercase ml-2 text-xl sm:text-3xl">
                impact.
              </span>
            </h2>
          </div>

          <div className="flex items-center gap-1.5 p-1 rounded-full glass-card bg-white/70 border border-white/70 text-xs font-mono max-w-full overflow-x-auto">
            {ALL_PROJECTS.map((proj, idx) => (
              <button
                key={proj.id}
                onClick={() => setManualIndex(idx)}
                className={`px-2.5 sm:px-3 py-1 rounded-full transition-all duration-200 cursor-pointer whitespace-nowrap text-[11px] sm:text-xs ${
                  currentIndex === idx
                    ? "bg-stone-950 text-white font-bold shadow-sm"
                    : "text-stone-600 hover:text-stone-900 hover:bg-white/40"
                }`}
              >
                {proj.title.split(" ")[0]}
              </button>
            ))}
          </div>
        </div>

        {/* Spatial Floating Project Artifact: Alternating Left & Right with strict max-w-sm / xl:max-w-md */}
        <div className="w-full flex items-center justify-between flex-1 my-2">
          {/* Left Flank Container */}
          <div
            className={`w-full max-w-sm xl:max-w-md pointer-events-auto transition-all duration-500 ${
              isLeft ? "opacity-100 translate-x-0" : "lg:opacity-0 lg:-translate-x-8 lg:pointer-events-none"
            }`}
          >
            {isLeft && (
              <ProjectCard
                project={currentProject}
                onSelectProject={onSelectProject}
              />
            )}
          </div>

          {/* Right Flank Container */}
          <div
            className={`w-full max-w-sm xl:max-w-md pointer-events-auto transition-all duration-500 flex justify-end ${
              !isLeft ? "opacity-100 translate-x-0" : "lg:opacity-0 lg:translate-x-8 lg:pointer-events-none"
            }`}
          >
            {!isLeft && (
              <ProjectCard
                project={currentProject}
                onSelectProject={onSelectProject}
              />
            )}
          </div>
        </div>

        {/* Bottom Status bar */}
        <div className="hidden lg:flex items-center justify-between pointer-events-auto text-xs font-mono text-stone-600 pt-2 border-t border-stone-300/40">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-600 animate-pulse" />
            <span>CASE STUDY 0{currentIndex + 1} OF 0{ALL_PROJECTS.length}</span>
            <span className="text-stone-400">•</span>
            <span className="text-stone-700 font-semibold">{currentProject.category.toUpperCase()}</span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/work"
              className="text-amber-800 hover:text-amber-950 font-bold flex items-center gap-1 group transition-colors"
            >
              <span>Explore All {ALL_PROJECTS.length} Works on Work Page</span>
              <ArrowUpRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
};

const ProjectCard: React.FC<{
  project: Project;
  onSelectProject: (p: Project) => void;
}> = ({ project, onSelectProject }) => {
  return (
    <div className="w-full glass-card p-4 sm:p-5 rounded-3xl border border-white/80 shadow-2xl transition-all duration-300 hover:shadow-3xl bg-white/85">
      <div className="flex items-center justify-between text-xs font-mono text-stone-500 mb-2 border-b border-stone-200/60 pb-1.5">
        <span className="font-semibold text-stone-700 uppercase tracking-wider bg-stone-100 px-2 py-0.5 rounded-full border border-stone-200">
          {project.badge || project.category}
        </span>
        <span className="font-mono text-stone-600 font-semibold">{project.year}</span>
      </div>

      <h3 className="text-xl sm:text-2xl font-extrabold text-stone-950 tracking-tight mb-1">
        {project.title}
      </h3>

      <p className="text-xs text-stone-700 leading-relaxed mb-3 font-normal line-clamp-2">
        {project.tagline}
      </p>

      {/* Visual Mockup Frame */}
      <div className="rounded-xl overflow-hidden border border-stone-800 bg-stone-950 p-3 mb-3 text-stone-100 shadow-inner">
        <div className="flex items-center justify-between pb-2 border-b border-stone-800 mb-2">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-red-500/80" />
            <span className="w-2 h-2 rounded-full bg-yellow-500/80" />
            <span className="w-2 h-2 rounded-full bg-green-500/80" />
            <span className="text-[10px] font-mono text-stone-400 ml-2">
              {project.liveUrl ? project.liveUrl.replace("https://", "") : `${project.id}.live`}
            </span>
          </div>
          <Monitor className="w-3 h-3 text-stone-400" />
        </div>

        <div className="space-y-1">
          <div className="text-[11px] font-mono text-amber-300 line-clamp-2">
            {project.description}
          </div>
          <div className="flex items-center justify-between pt-1.5 text-[10px] font-mono border-t border-stone-800/80">
            <span className="text-stone-400">CLIENT: {project.client}</span>
            <span className="text-emerald-400 font-bold">{project.metrics.value}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1 mb-4">
        {project.tech.slice(0, 4).map((t) => (
          <span
            key={t}
            className="px-2 py-0.5 rounded-md bg-stone-200/80 text-stone-800 text-[10px] font-mono font-medium"
          >
            {t}
          </span>
        ))}
        {project.tech.length > 4 && (
          <span className="px-1.5 py-0.5 rounded-md bg-stone-100 text-stone-500 text-[10px] font-mono">
            +{project.tech.length - 4}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={() => onSelectProject(project)}
          className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-stone-950 text-stone-50 hover:bg-stone-800 text-xs font-semibold tracking-wider transition-all shadow-md cursor-pointer hover:scale-[1.02] active:scale-98"
        >
          <span>VIEW CASE STUDY</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>

        {project.liveUrl && (
          <a
            href={project.liveUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open Live Website"
            className="p-2.5 rounded-full glass-card bg-amber-500/10 hover:bg-amber-500/20 text-amber-900 border border-amber-500/30 transition-all hover:scale-105"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </div>
    </div>
  );
};
