import React from 'react';
import styles from './technician.module.css';

interface DefsProps {
  prefix: string;
}

/**
 * Shared HDRI-inspired PBR material gradients and specular highlights.
 * Light rig:
 *  - Cool overcast key light from upper-right (26deg angle)
 *  - Warm amber bounce from lower-right lamp/floor edge
 *  - Cool slate ambient ground fill reflecting under overhangs
 */
export function TechnicianPbrDefs({ prefix }: DefsProps) {
  const id = (name: string) => `${prefix}-${name}`;

  return (
    <defs>
      {/* Clearcoat ABS Hard Hat Dome */}
      <linearGradient id={id('hatDome')} x1="18%" y1="4%" x2="84%" y2="96%">
        <stop offset="0%" stopColor="#FFE98A" />
        <stop offset="28%" stopColor="#FFD24C" />
        <stop offset="68%" stopColor="#F5A60A" />
        <stop offset="100%" stopColor="#B86B00" />
      </linearGradient>

      {/* Softbox sky reflection band across ABS shell */}
      <radialGradient id={id('hatSpec')} cx="36%" cy="28%" r="48%">
        <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.92" />
        <stop offset="35%" stopColor="#FFF7D6" stopOpacity="0.48" />
        <stop offset="100%" stopColor="#FFC233" stopOpacity="0" />
      </radialGradient>

      {/* Center ridge metallic bevel */}
      <linearGradient id={id('hatRib')} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFF4B8" />
        <stop offset="48%" stopColor="#FFD24C" />
        <stop offset="100%" stopColor="#D98300" />
      </linearGradient>

      {/* Hard hat brim with warm bounce underneath */}
      <linearGradient id={id('hatBrim')} x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor="#FFCA3A" />
        <stop offset="46%" stopColor="#E69200" />
        <stop offset="100%" stopColor="#9A5B00" />
      </linearGradient>

      {/* Skin subsurface terminator shading */}
      <radialGradient id={id('skin')} cx="34%" cy="30%" r="72%">
        <stop offset="0%" stopColor="#FCD9BE" />
        <stop offset="48%" stopColor="#F1C3A2" />
        <stop offset="82%" stopColor="#D89F7D" />
        <stop offset="100%" stopColor="#BD7E60" />
      </radialGradient>

      <linearGradient id={id('skinBack')} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#E8B898" />
        <stop offset="100%" stopColor="#BC8566" />
      </linearGradient>

      {/* Dark hair with cool sky sheen */}
      <linearGradient id={id('hair')} x1="20%" y1="0%" x2="80%" y2="100%">
        <stop offset="0%" stopColor="#4B4854" />
        <stop offset="45%" stopColor="#2B2625" />
        <stop offset="100%" stopColor="#141215" />
      </linearGradient>

      {/* Matte twill trousers (high roughness) */}
      <linearGradient id={id('pantFront')} x1="0%" y1="0%" x2="100%" y2="20%">
        <stop offset="0%" stopColor="#4A5D75" />
        <stop offset="32%" stopColor="#334155" />
        <stop offset="82%" stopColor="#1E293B" />
        <stop offset="100%" stopColor="#0F172A" />
      </linearGradient>

      <linearGradient id={id('pantBack')} x1="0%" y1="0%" x2="100%" y2="20%">
        <stop offset="0%" stopColor="#2C3A4E" />
        <stop offset="55%" stopColor="#1E293B" />
        <stop offset="100%" stopColor="#0F172A" />
      </linearGradient>

      {/* Satin-scuffed leather work boot + specular toe cap */}
      <linearGradient id={id('bootLeather')} x1="15%" y1="0%" x2="85%" y2="100%">
        <stop offset="0%" stopColor="#57534E" />
        <stop offset="28%" stopColor="#292524" />
        <stop offset="78%" stopColor="#171412" />
        <stop offset="100%" stopColor="#0C0A09" />
      </linearGradient>

      <linearGradient id={id('bootBack')} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#3A3634" />
        <stop offset="100%" stopColor="#111010" />
      </linearGradient>

      {/* Crisp cotton work shirt with cool ambient fold shadows */}
      <linearGradient id={id('shirt')} x1="0%" y1="0%" x2="100%" y2="85%">
        <stop offset="0%" stopColor="#FFFFFF" />
        <stop offset="52%" stopColor="#F1F3FA" />
        <stop offset="88%" stopColor="#D3D9E8" />
        <stop offset="100%" stopColor="#B8C2D6" />
      </linearGradient>

      {/* Matte technical utility vest fabric */}
      <linearGradient id={id('vest')} x1="10%" y1="0%" x2="90%" y2="100%">
        <stop offset="0%" stopColor="#434754" />
        <stop offset="30%" stopColor="#2E323D" />
        <stop offset="76%" stopColor="#1C1E26" />
        <stop offset="100%" stopColor="#121319" />
      </linearGradient>

      {/* Retro-reflective metallic silver safety tape */}
      <linearGradient id={id('hiVis')} x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#B9C5D4" />
        <stop offset="34%" stopColor="#FFFFFF" />
        <stop offset="66%" stopColor="#E2E8F0" />
        <stop offset="100%" stopColor="#8E9BAE" />
      </linearGradient>

      {/* Anisotropic brushed steel (wrench & belt buckle) */}
      <linearGradient id={id('steel')} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFFFFF" />
        <stop offset="22%" stopColor="#CBD5E1" />
        <stop offset="48%" stopColor="#64748B" />
        <stop offset="72%" stopColor="#E2E8F0" />
        <stop offset="100%" stopColor="#334155" />
      </linearGradient>

      {/* Satin brass / gold glint for badge & sparks */}
      <linearGradient id={id('amberStrip')} x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stopColor="#FDE047" />
        <stop offset="45%" stopColor="#FFC233" />
        <stop offset="100%" stopColor="#C27803" />
      </linearGradient>

      {/* Brand red anodized chest tag */}
      <linearGradient id={id('redMetal')} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#F0524D" />
        <stop offset="48%" stopColor="#C82823" />
        <stop offset="100%" stopColor="#881612" />
      </linearGradient>

      {/* Anodized dark aluminum smartphone chassis + glass reflection */}
      <linearGradient id={id('phoneMetal')} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#52525B" />
        <stop offset="28%" stopColor="#18181C" />
        <stop offset="72%" stopColor="#27272A" />
        <stop offset="100%" stopColor="#09090B" />
      </linearGradient>

      <linearGradient id={id('phoneScreen')} x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stopColor="#FFFFFF" />
        <stop offset="32%" stopColor="#D1FAE5" />
        <stop offset="100%" stopColor="#6EE7B7" />
      </linearGradient>

      {/* Soft emerald face bounce from phone */}
      <radialGradient id={id('phoneGlow')} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#10B981" stopOpacity="0.65" />
        <stop offset="55%" stopColor="#34D399" stopOpacity="0.2" />
        <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

interface FigureProps {
  prefix: string;
  className: string;
  isReflection?: boolean;
}

/**
 * Detailed 3/4 Male Field Technician SVG with PBR materials, clearcoat speculars,
 * brushed metal hardware, retro-reflective hi-vis tape, and HDRI rim highlights.
 * Shared verbatim by the live actor and its planar wet-floor mirror reflection.
 */
export function TechnicianFigure({ prefix, className, isReflection = false }: FigureProps) {
  const url = (name: string) => `url(#${prefix}-${name})`;

  return (
    <svg
      viewBox="0 0 112 136"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <TechnicianPbrDefs prefix={prefix} />

      {/* Back leg — exact hip pivot (55, 76) + knee pivot (62, 102) */}
      <g className={styles.legR}>
        <path
          d="M55 76 L62 102"
          stroke={url('pantBack')}
          strokeWidth="11.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <g className={styles.shinR}>
          <path
            d="M62 102 L65 123"
            stroke={url('pantBack')}
            strokeWidth="11.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M53 122.5 H69 C70.5 122.5 71.5 124 71.5 125.8 V129 H49.5 V126.2 C49.5 124.2 51 122.5 53 122.5 Z"
            fill={url('bootBack')}
            stroke="#111114"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path d="M51 125.2 H66" stroke="#78716C" strokeWidth="1.1" strokeLinecap="round" opacity="0.55" />
          <path d="M49 129.2 H72" stroke="#44403C" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      </g>

      {/* Back arm — exact shoulder pivot (54, 53) + elbow pivot (43, 60) */}
      <g className={styles.armR}>
        <path d="M54 53 L43 60" stroke="#D5DBE7" strokeWidth="8.5" strokeLinecap="round" />
        <g className={styles.forearmR}>
          <path d="M43 60 L28 56.5" stroke={url('skinBack')} strokeWidth="6.4" strokeLinecap="round" />
          <circle cx="26.5" cy="56.2" r="4.3" fill={url('skinBack')} stroke="#161616" strokeWidth="1.5" />
        </g>
      </g>

      {/* Front leg — exact hip pivot (52, 76) + knee pivot (46, 103) */}
      <g className={styles.legL}>
        <path
          d="M52 76 L46 103"
          stroke={url('pantFront')}
          strokeWidth="12"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Cargo pocket & ambient seam occlusion */}
        <rect
          x="44"
          y="88"
          width="9"
          height="10"
          rx="1.5"
          fill="#223044"
          stroke="#111827"
          strokeWidth="1"
          opacity="0.82"
        />
        <path d="M44.5 90.5 H52.5" stroke="#64748B" strokeWidth="0.9" opacity="0.65" />
        {/* HDRI sky rim highlight down front thigh */}
        <path d="M48.5 79.5 L44.2 100.5" stroke="#CBD5E1" strokeWidth="1.4" opacity="0.58" strokeLinecap="round" />
        <g className={styles.shinL}>
          <path
            d="M46 103 L44 123"
            stroke={url('pantFront')}
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M42.8 105 L41.2 119" stroke="#CBD5E1" strokeWidth="1.3" opacity="0.52" strokeLinecap="round" />
          {/* Ankle ambient crease above boot cuff */}
          <path d="M39.5 122.2 H49" stroke="#0F172A" strokeWidth="1.8" opacity="0.48" strokeLinecap="round" />
          {/* Satin leather work boot */}
          <path
            d="M31.5 122.5 H49 C50.8 122.5 52 124 52 126 V129.5 H28.5 V126.6 C28.5 124.3 29.8 122.5 31.5 122.5 Z"
            fill={url('bootLeather')}
            stroke="#111114"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          {/* Steel-toe specular highlight */}
          <path d="M30.8 125.6 Q34.5 123.6 39.2 125.0" stroke="#E7E5E4" strokeWidth="1.4" strokeLinecap="round" opacity="0.72" />
          {/* Warm floor bounce on boot heel */}
          <path d="M43 128 H49.5" stroke="#D97706" strokeWidth="0.9" strokeLinecap="round" opacity="0.32" />
          <path d="M28 129.8 H52.5" stroke="#0C0A09" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      </g>

      {/* Torso */}
      <g>
        <path
          d="M41.5 74 H66.5 L68 83 H40 Z"
          fill={url('pantFront')}
          stroke="#111114"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        {/* Leather utility belt + brushed steel buckle */}
        <rect x="41" y="72.5" width="26" height="5" rx="1.5" fill="#18181C" />
        <path d="M41.5 73.2 H66.5" stroke="#52525B" strokeWidth="0.8" opacity="0.7" />
        <rect x="43.5" y="73.3" width="6" height="3.4" rx="0.8" fill={url('steel')} stroke="#1E293B" strokeWidth="0.7" />
        <line x1="45" y1="73.6" x2="48" y2="73.6" stroke="#FFFFFF" strokeWidth="0.7" opacity="0.9" />

        {/* Tool pouch + anisotropic brushed-steel wrench */}
        <path d="M60 72 L60.8 66.5" stroke={url('steel')} strokeWidth="2.6" strokeLinecap="round" />
        <path d="M59.4 71.2 L60.1 66.8" stroke="#FFFFFF" strokeWidth="0.8" strokeLinecap="round" opacity="0.85" />
        <circle cx="61" cy="65.5" r="2.35" fill={url('steel')} stroke="#161616" strokeWidth="1.05" />
        <path d="M60.2 64.4 A1.5 1.5 0 0 1 62 64.6" stroke="#FFFFFF" strokeWidth="0.8" strokeLinecap="round" opacity="0.9" />
        <rect x="57.5" y="72" width="9" height="10" rx="2" fill={url('vest')} stroke="#111114" strokeWidth="1.5" />
        <rect x="59" y="74.2" width="6" height="1.8" rx="0.6" fill={url('amberStrip')} />
        {/* Under-belt ambient occlusion line */}
        <path d="M41.5 78.2 H56.8" stroke="#020617" strokeWidth="1.1" opacity="0.35" />

        {/* Shirt */}
        <path
          d="M42.5 45 C42.5 41.8 45.5 39.8 54 39.8 C62.5 39.8 65.5 41.8 65.5 45 L66.5 72.5 H41.5 Z"
          fill={url('shirt')}
          stroke="#161616"
          strokeWidth="1.95"
          strokeLinejoin="round"
        />
        <path d="M46.8 39.8 L53 47 L59.2 39.8" stroke="#161616" strokeWidth="1.6" fill="#FFFFFF" strokeLinejoin="round" />
        {/* Shirt lapel ambient shadow */}
        <path d="M49 44.5 L53 48.2 L57 44.5" stroke="#94A3B8" strokeWidth="1" fill="none" opacity="0.55" />

        {/* Slate Utility Vest (matte fabric + subtle specular shoulder rim) */}
        <path
          d="M42 46 L48 44 L51 50.5 V72.5 H41 Z"
          fill={url('vest')}
          stroke="#111114"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M66 46 L60 44 L56 50.5 V72.5 H67 Z"
          fill={url('vest')}
          stroke="#111114"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        {/* Vest HDRI upper shoulder rim highlights */}
        <path d="M42.5 46.2 L47.6 44.8" stroke="#94A3B8" strokeWidth="1.3" strokeLinecap="round" opacity="0.82" />
        <path d="M60.2 44.8 L65.4 46.2" stroke="#E2E8F0" strokeWidth="1.4" strokeLinecap="round" opacity="0.85" />
        {/* Subtle vertical stitching seam */}
        <line x1="49.2" y1="51" x2="49.2" y2="71.5" stroke="#0F172A" strokeWidth="0.8" strokeDasharray="2 2" opacity="0.5" />
        <line x1="58" y1="51" x2="58" y2="71.5" stroke="#0F172A" strokeWidth="0.8" strokeDasharray="2 2" opacity="0.5" />

        {/* Retro-reflective metallic silver & amber safety strips */}
        <rect x="41.5" y="60.5" width="9" height="3.2" rx="0.6" fill={url('hiVis')} />
        <rect x="56.5" y="60.5" width="10" height="3.2" rx="0.6" fill={url('hiVis')} />
        <rect x="41.5" y="64" width="9" height="1.5" rx="0.4" fill={url('amberStrip')} />
        <rect x="56.5" y="64" width="10" height="1.5" rx="0.4" fill={url('amberStrip')} />
        <rect x="42.8" y="48.5" width="2.6" height="10.5" rx="0.6" fill={url('hiVis')} opacity="0.94" />
        <rect x="61.8" y="48.5" width="2.6" height="10.5" rx="0.6" fill={url('hiVis')} opacity="0.94" />

        {/* Anodized red ID badge + lanyard */}
        <rect x="57.5" y="52.5" width="5.8" height="4.2" rx="0.8" fill={url('redMetal')} stroke="#450A0A" strokeWidth="0.6" />
        <line x1="58.2" y1="53.3" x2="62.2" y2="53.3" stroke="#FCA5A5" strokeWidth="0.6" opacity="0.85" />
        <line x1="62" y1="52.5" x2="62.6" y2="48.5" stroke="#161616" strokeWidth="1.4" strokeLinecap="round" />
        {/* Vest pocket radio/clip */}
        <rect x="44.2" y="52.5" width="4.2" height="5.2" rx="1" fill="#18181C" />
        <line x1="45" y1="53.4" x2="47.4" y2="53.4" stroke="#64748B" strokeWidth="0.7" opacity="0.8" />
      </g>

      {/* Head — exact neck pivot (54, 40) */}
      <g className={styles.techHead}>
        <rect
          x="49.2"
          y="34"
          width="9.8"
          height="9"
          rx="2.8"
          fill={url('skinBack')}
          stroke="#161616"
          strokeWidth="1.7"
        />
        {/* Neck shadow directly under jawline (ambient occlusion) */}
        <path d="M49.8 36.2 Q54 39.2 58.6 36.4" stroke="#7C3F28" strokeWidth="2.1" opacity="0.34" strokeLinecap="round" />
        {/* Back hair */}
        <path
          d="M58 21 H67.2 C67.6 26.5 66 31.8 61.5 33.8 L57.5 31 Z"
          fill={url('hair')}
          stroke="#111114"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        {/* Face with subsurface skin gradient */}
        <path
          d="M42 22 C42 14.5 64.2 14.5 64.2 24.5 C64.2 31.8 59 37.8 52 37.8 C46.4 37.8 42.4 34.4 42.2 29.2 L40 27.1 C39.3 26.4 39.7 25.2 40.7 24.8 L42 24.2 Z"
          fill={url('skin')}
          stroke="#161616"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        {/* Soft cheek/nose ridge specular */}
        <path d="M43.4 26.6 L41.8 25.4" stroke="#FFF4E6" strokeWidth="1.05" opacity="0.72" strokeLinecap="round" />
        {/* Emerald screen bounce light illuminating face during phone check */}
        {!isReflection && (
          <ellipse
            cx="47"
            cy="29.5"
            rx="9"
            ry="8"
            fill={url('phoneGlow')}
            className={styles.facePhoneGlow}
          />
        )}
        {/* Sideburn + ear */}
        <path d="M56.2 21.8 H61.8 V28.5 C61.2 29.4 59.5 29.4 58.6 28.2 L56.8 25 Z" fill={url('hair')} />
        <circle cx="59.4" cy="27.2" r="2.7" fill={url('skinBack')} stroke="#161616" strokeWidth="1.4" />

        {/* Facial expressions — skip redundant hidden layers in planar mirror reflection */}
        {!isReflection ? (
          <>
            {/* Expression 1: Focused / Normal */}
            <g className={styles.faceNormal}>
              <path d="M43.8 22.8 Q46.6 21.2 49.8 22.2" stroke="#2B2625" strokeWidth="2" strokeLinecap="round" />
              <ellipse cx="47" cy="25.8" rx="1.8" ry="2.1" fill="#161616" />
              <circle cx="46.4" cy="25.1" r="0.65" fill="#FFFFFF" />
              <path d="M44 31.6 Q47.4 33.4 51 31.2" stroke="#7A3E30" strokeWidth="1.6" strokeLinecap="round" />
            </g>

            {/* Expression 2: Frustrated / Sarcastic Side-Eye */}
            <g className={styles.faceSarcastic}>
              <path d="M43.2 23.4 L50.4 22.2" stroke="#2B2625" strokeWidth="2.2" strokeLinecap="round" />
              <path d="M44.6 25.8 H49.6" stroke="#161616" strokeWidth="1.8" strokeLinecap="round" />
              <path d="M45.2 26 A2 2.2 0 0 0 49.2 26 Z" fill="#161616" />
              <path d="M43.5 32.2 Q47 30.8 51.2 31.8" stroke="#7A3E30" strokeWidth="1.8" strokeLinecap="round" />
              <path d="M55 21 C56.2 22.8 56.2 24.4 55 24.6 C53.8 24.4 53.8 22.8 55 21 Z" fill="#38BDF8" stroke="#0284C7" strokeWidth="0.6" />
            </g>

            {/* Expression 3: Exaggerated EVIL grin */}
            <g className={styles.faceEvil}>
              <path d="M40.8 22.8 L44.4 24.4" stroke="#2B2625" strokeWidth="2.1" strokeLinecap="round" />
              <path d="M46.2 24.4 L52.0 21.8" stroke="#2B2625" strokeWidth="2.3" strokeLinecap="round" />
              <ellipse cx="42.7" cy="26.4" rx="1.6" ry="2.2" fill="#FFFFFF" stroke="#161616" strokeWidth="1.2" />
              <circle cx="43.1" cy="26.5" r="1.0" fill="#161616" />
              <ellipse cx="48.0" cy="26.4" rx="2.4" ry="2.7" fill="#FFFFFF" stroke="#161616" strokeWidth="1.3" />
              <circle cx="48.4" cy="26.5" r="1.35" fill="#161616" />
              <circle cx="47.8" cy="25.6" r="0.65" fill="#FFC233" />
              <path
                d="M41.8 30.2 C44.2 36.4 53.2 36.2 55.2 29.8 C50.8 32.0 45.6 32.0 41.8 30.2 Z"
                fill="#FFFFFF"
                stroke="#161616"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <line x1="45.8" y1="31.2" x2="45.8" y2="34.2" stroke="#161616" strokeWidth="0.9" opacity="0.45" />
              <line x1="49.2" y1="31.4" x2="49.2" y2="34.4" stroke="#161616" strokeWidth="0.9" opacity="0.45" />
              <line x1="52.2" y1="31.0" x2="52.2" y2="33.6" stroke="#161616" strokeWidth="0.9" opacity="0.45" />
            </g>
          </>
        ) : (
          <path d="M44 31.6 Q47.4 33.4 51 31.2" stroke="#7A3E30" strokeWidth="1.6" strokeLinecap="round" />
        )}

        {/* Glossy clearcoat ABS Yellow Safety Hard Hat */}
        <path
          d="M38.2 20.2 C38.2 9.2 66.8 9.2 66.8 20.2 Z"
          fill={url('hatDome')}
          stroke="#161616"
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        {/* Softbox HDRI dome sheen */}
        <path d="M39.4 19.6 C39.4 10.6 65.4 10.6 65.4 19.6 Z" fill={url('hatSpec')} />
        {/* Center crest rib with metallic bevel */}
        <path
          d="M49.2 10.6 C51 9.1 54.4 9.1 56.2 10.6 L56.8 19.6 H48.6 Z"
          fill={url('hatRib')}
          stroke="#161616"
          strokeWidth="1.2"
        />
        {/* Crisp clearcoat specular arcs */}
        <path d="M42.8 15.8 C44.8 12.6 47.4 11.8 49 11.8" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" opacity="0.9" />
        <path d="M58.4 13.0 C61.2 13.8 63.1 15.5 63.9 17.6" stroke="#FFFBEB" strokeWidth="1.2" strokeLinecap="round" opacity="0.58" />
        {/* Brim with top catchlight and warm lower bounce */}
        <path
          d="M32.2 20.2 C34.8 18.8 39.5 19.2 41.8 19.6 H67.2 C68.6 19.6 69.2 20.9 68.1 21.9 H32.6 C31.4 21.9 31.1 20.8 32.2 20.2 Z"
          fill={url('hatBrim')}
          stroke="#161616"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path d="M34 20.1 H66.4" stroke="#FEF9C3" strokeWidth="0.9" opacity="0.72" strokeLinecap="round" />
        {/* Under-brim ambient occlusion shadow across forehead */}
        <path d="M42 22.7 H63.8" stroke="#161616" strokeWidth="1.8" opacity="0.22" strokeLinecap="round" />
      </g>

      {/* Front arm — exact shoulder pivot (52, 51) + elbow pivot (45.5, 59) + glowing phone */}
      <g className={styles.armL}>
        <path d="M52 51 L46 58.5" stroke={url('shirt')} strokeWidth="9.5" strokeLinecap="round" />
        <path d="M52 51 L46 58.5" stroke="#161616" strokeWidth="1.8" strokeLinecap="round" />
        <path d="M52 51 L46 58.5" stroke={url('shirt')} strokeWidth="6.4" strokeLinecap="round" />
        {/* HDRI upper-sleeve catchlight */}
        <path d="M51 49.6 L45.8 55.6" stroke="#FFFFFF" strokeWidth="1.3" strokeLinecap="round" opacity="0.88" />
        <g className={styles.forearmL}>
          <path d="M45 59.5 L28 58.8" stroke={url('skin')} strokeWidth="6.4" strokeLinecap="round" />
          <path d="M45 59.5 L28 58.8" stroke="#161616" strokeWidth="1.6" strokeLinecap="round" opacity="0.22" />
          <path d="M44 58.1 L30 57.6" stroke="#FFF4E6" strokeWidth="1" strokeLinecap="round" opacity="0.6" />
          <line x1="43.8" y1="55.6" x2="46.2" y2="62.2" stroke="#161616" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="25.5" cy="58.5" r="4.8" fill={url('skin')} stroke="#161616" strokeWidth="1.6" />

          {/* Anodized smartphone held during Salary Credited check (67.5%–78.2%) */}
          <g className={styles.phoneProp}>
            {!isReflection && (
              <ellipse cx="20.5" cy="52" rx="14" ry="18" fill={url('phoneGlow')} opacity="0.65" />
            )}
            <rect x="14" y="42" width="13" height="21" rx="2.5" fill={url('phoneMetal')} stroke="#09090B" strokeWidth="1.4" />
            <rect x="15.8" y="44.2" width="9.4" height="15.2" rx="1.2" fill={url('phoneScreen')} />
            <rect x="17" y="46.5" width="7" height="3.2" rx="0.8" fill="#059669" />
            <line x1="17.2" y1="52.5" x2="23.8" y2="52.5" stroke="#059669" strokeWidth="1.1" strokeLinecap="round" />
            <line x1="17.2" y1="55.2" x2="22" y2="55.2" stroke="#10B981" strokeWidth="1.1" strokeLinecap="round" />
            {/* Diagonal glass specular streak */}
            <path d="M16.2 44.8 L24.6 44.8 L16.2 53.5 Z" fill="#FFFFFF" opacity="0.45" />
            <circle cx="20.5" cy="61" r="0.85" fill="#71717A" />
          </g>
        </g>
      </g>
    </svg>
  );
}

/**
 * Exact 1:1 PBR head & palm peek cameo matching TechnicianFigure.
 */
export function PeekTechnicianSvg() {
  const prefix = 'tc-peek';
  const url = (name: string) => `url(#${prefix}-${name})`;

  return (
    <svg
      viewBox="0 0 84 96"
      className={styles.peekSvg}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <TechnicianPbrDefs prefix={prefix} />

      <g className={styles.peekHeadGroup}>
        <g transform="translate(13, 20)">
          <rect x="49.2" y="34" width="9.8" height="9" rx="2.8" fill={url('skinBack')} stroke="#161616" strokeWidth="1.7" />
          <path d="M49.8 36.2 Q54 39.2 58.6 36.4" stroke="#7C3F28" strokeWidth="2" opacity="0.34" strokeLinecap="round" />
          <path
            d="M58 21 H67.2 C67.6 26.5 66 31.8 61.5 33.8 L57.5 31 Z"
            fill={url('hair')}
            stroke="#111114"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M42 22 C42 14.5 64.2 14.5 64.2 24.5 C64.2 31.8 59 37.8 52 37.8 C46.4 37.8 42.4 34.4 42.2 29.2 L40 27.1 C39.3 26.4 39.7 25.2 40.7 24.8 L42 24.2 Z"
            fill={url('skin')}
            stroke="#161616"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M43.4 26.6 L41.8 25.4" stroke="#FFF4E6" strokeWidth="1.05" opacity="0.72" strokeLinecap="round" />
          <path d="M56.2 21.8 H61.8 V28.5 C61.2 29.4 59.5 29.4 58.6 28.2 L56.8 25 Z" fill={url('hair')} />
          <circle cx="59.4" cy="27.2" r="2.7" fill={url('skinBack')} stroke="#161616" strokeWidth="1.4" />
          <path d="M43.8 23.2 Q46.6 22.0 49.8 23.2" stroke="#2B2625" strokeWidth="2" strokeLinecap="round" />
          <ellipse cx="47" cy="25.8" rx="1.8" ry="2.1" fill="#161616" />
          <circle cx="46.4" cy="25.1" r="0.65" fill="#FFFFFF" />
          <path d="M44.2 32.0 Q47.4 31.0 50.8 32.4" stroke="#7A3E30" strokeWidth="1.6" strokeLinecap="round" />
          <path
            d="M38.2 20.2 C38.2 9.2 66.8 9.2 66.8 20.2 Z"
            fill={url('hatDome')}
            stroke="#161616"
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
          <path d="M39.4 19.6 C39.4 10.6 65.4 10.6 65.4 19.6 Z" fill={url('hatSpec')} />
          <path
            d="M49.2 10.6 C51 9.1 54.4 9.1 56.2 10.6 L56.8 19.6 H48.6 Z"
            fill={url('hatRib')}
            stroke="#161616"
            strokeWidth="1.2"
          />
          <path d="M42.8 15.8 C44.8 12.6 47.4 11.8 49 11.8" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" opacity="0.9" />
          <path d="M58.4 13.0 C61.2 13.8 63.1 15.5 63.9 17.6" stroke="#FFFBEB" strokeWidth="1.2" strokeLinecap="round" opacity="0.58" />
          <path
            d="M32.2 20.2 C34.8 18.8 39.5 19.2 41.8 19.6 H67.2 C68.6 19.6 69.2 20.9 68.1 21.9 H32.6 C31.4 21.9 31.1 20.8 32.2 20.2 Z"
            fill={url('hatBrim')}
            stroke="#161616"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          <path d="M34 20.1 H66.4" stroke="#FEF9C3" strokeWidth="0.9" opacity="0.72" strokeLinecap="round" />
          <path d="M42 22.7 H63.8" stroke="#161616" strokeWidth="1.8" opacity="0.22" strokeLinecap="round" />
        </g>
      </g>

      {/* Gripping palm wrapping the right steel-ruler edge with contact shadow */}
      <g className={styles.peekPalm}>
        <rect x="70" y="61" width="13" height="10" rx="5" fill="#0F172A" opacity="0.2" />
        <rect x="70" y="59" width="13" height="10.4" rx="5" fill={url('skin')} stroke="#161616" strokeWidth="1.6" />
        <path d="M72.5 60.4 H80.5" stroke="#FFF4E6" strokeWidth="0.9" strokeLinecap="round" opacity="0.65" />
        <line x1="74" y1="61.5" x2="74" y2="67" stroke="#B67E5F" strokeWidth="1" strokeLinecap="round" />
        <line x1="77.2" y1="61.5" x2="77.2" y2="67" stroke="#B67E5F" strokeWidth="1" strokeLinecap="round" />
        <line x1="80.2" y1="62" x2="80.2" y2="66.6" stroke="#B67E5F" strokeWidth="1" strokeLinecap="round" />
      </g>
    </svg>
  );
}
