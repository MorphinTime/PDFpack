'use client';

import React from 'react';
import { Landmark } from 'lucide-react';
import styles from './technician.module.css';

interface PaperSpec {
  id: number;
  cls: string;
  variant: 'cover' | 'sheet' | 'marked';
}

const TOSSED_PAPERS: PaperSpec[] = [
  { id: 1, cls: styles.paper1, variant: 'cover' },
  { id: 2, cls: styles.paper2, variant: 'marked' },
  { id: 3, cls: styles.paper3, variant: 'sheet' },
  { id: 4, cls: styles.paper4, variant: 'marked' },
  { id: 5, cls: styles.paper5, variant: 'sheet' },
  { id: 6, cls: styles.paper6, variant: 'sheet' },
  { id: 7, cls: styles.paper7, variant: 'marked' },
  { id: 8, cls: styles.paper8, variant: 'sheet' },
  { id: 9, cls: styles.paper9, variant: 'cover' },
  { id: 10, cls: styles.paper10, variant: 'sheet' },
];

/**
 * 24-second animated field technician comedy sequence anchored on the bottom edge
 * of the login showcase stage:
 *  - Peeks from the right edge ("Kitna time lagega?")
 *  - Slips & visibly tumbles onto the floor inside the frame (dust + pebbles + bonk rays)
 *  - Stands up, dusts off & stretches
 *  - Jumps (takeoff puffs + speed lines) to grab the stacked WorkPacks, lands with dust
 *  - Reads them seriously -> sarcastic look ("Yeh kaam bhi main hi karu?")
 *  - Walks left (synced 8-step stride, exact joint pivots) -> pulls out phone
 *  - "Salary Credited!" bank bubble pops right above him while checking his phone
 *  - Evil mischievous grin -> throws all 10 papers sky-high -> runs off happily left
 *  - All 10 papers keep fluttering & falling under gravity after he disappears!
 */
export function TechnicianComedy() {
  return (
    <div className={styles.comedyStage} aria-hidden="true">
      {/* 1. Falling Papers Layer (independent of technician exit so papers keep falling!) */}
      <div className={styles.papersLayer}>
        {TOSSED_PAPERS.map((p) => (
          <div
            key={p.id}
            className={`${styles.tossPaper} ${p.cls} ${p.variant === 'cover'
              ? styles.paperCover
              : p.variant === 'marked'
                ? styles.paperMarked
                : styles.paperPlain
              }`}
          >
            {p.variant === 'cover' ? (
              <>
                <span className={styles.pNavy} />
                <span className={styles.pGreen} />
                <i />
                <i />
              </>
            ) : p.variant === 'marked' ? (
              <>
                <i />
                <span className={styles.pRedBox} />
                <i />
              </>
            ) : (
              <>
                <i />
                <i />
                <i />
              </>
            )}
          </div>
        ))}
      </div>

      {/* 2. Right-Edge Peeking Cameo -> Visible Tumble Fall Inside Frame */}
      <div className={styles.peekActor}>
        <div className={styles.bubblePeek}>
          <span>Aur kitna time lagega?</span>
        </div>

        <svg
          viewBox="0 0 84 96"
          className={styles.peekSvg}
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Peeking head — exact 1:1 scale & geometry copied from .techSvg */}
          <g className={styles.peekHeadGroup}>
            <g transform="translate(13, 20)">
              <rect x="49.2" y="34" width="9.8" height="9" rx="2.8" fill="#E4B290" stroke="#161616" strokeWidth="1.7" />
              <path d="M58 21 H67.2 C67.6 26.5 66 31.8 61.5 33.8 L57.5 31 Z" fill="#2B2625" stroke="#161616" strokeWidth="1.4" strokeLinejoin="round" />
              <path
                d="M42 22 C42 14.5 64.2 14.5 64.2 24.5 C64.2 31.8 59 37.8 52 37.8 C46.4 37.8 42.4 34.4 42.2 29.2 L40 27.1 C39.3 26.4 39.7 25.2 40.7 24.8 L42 24.2 Z"
                fill="#F1C3A2"
                stroke="#161616"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <path d="M56.2 21.8 H61.8 V28.5 C61.2 29.4 59.5 29.4 58.6 28.2 L56.8 25 Z" fill="#2B2625" />
              <circle cx="59.4" cy="27.2" r="2.7" fill="#E5B594" stroke="#161616" strokeWidth="1.4" />
              {/* Impatient expression matching .techSvg eye/brow/mouth scale */}
              <path d="M43.8 23.2 Q46.6 22.0 49.8 23.2" stroke="#2B2625" strokeWidth="2" strokeLinecap="round" />
              <ellipse cx="47" cy="25.8" rx="1.8" ry="2.1" fill="#161616" />
              <circle cx="46.4" cy="25.1" r="0.6" fill="#FFFFFF" />
              <path d="M44.2 32.0 Q47.4 31.0 50.8 32.4" stroke="#7A3E30" strokeWidth="1.6" strokeLinecap="round" />
              {/* Exact Yellow Safety Hard Hat from .techSvg */}
              <path d="M38.2 20.2 C38.2 9.2 66.8 9.2 66.8 20.2 Z" fill="#FFC233" stroke="#161616" strokeWidth="1.9" strokeLinejoin="round" />
              <path d="M49.2 10.6 C51 9.1 54.4 9.1 56.2 10.6 L56.8 19.6 H48.6 Z" fill="#FFD15C" stroke="#161616" strokeWidth="1.2" />
              <path d="M43.5 15.2 C45.5 12.6 47.8 12.1 48.8 12.1" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" opacity="0.72" />
              <path
                d="M32.2 20.2 C34.8 18.8 39.5 19.2 41.8 19.6 H67.2 C68.6 19.6 69.2 20.9 68.1 21.9 H32.6 C31.4 21.9 31.1 20.8 32.2 20.2 Z"
                fill="#EF9E02"
                stroke="#161616"
                strokeWidth="1.75"
                strokeLinejoin="round"
              />
              <path d="M42 22.4 H63.8" stroke="#161616" strokeWidth="1" opacity="0.16" />
            </g>
          </g>

          {/* Both gripping hands — exact 9.6px diameter matching .techSvg hands (r=4.8) */}
          <g className={styles.peekHands}>
            <rect x="72" y="17" width="12" height="9.6" rx="4.8" fill="#F1C3A2" stroke="#161616" strokeWidth="1.6" />
            <line x1="76" y1="19.2" x2="76" y2="24.4" stroke="#C79070" strokeWidth="1" strokeLinecap="round" />
            <line x1="79.2" y1="19.2" x2="79.2" y2="24.4" stroke="#C79070" strokeWidth="1" strokeLinecap="round" />

            <rect x="72" y="61" width="12" height="9.6" rx="4.8" fill="#F1C3A2" stroke="#161616" strokeWidth="1.6" />
            <line x1="76" y1="63.2" x2="76" y2="68.4" stroke="#C79070" strokeWidth="1" strokeLinecap="round" />
            <line x1="79.2" y1="63.2" x2="79.2" y2="68.4" stroke="#C79070" strokeWidth="1" strokeLinecap="round" />
          </g>
        </svg>
      </div>

      {/* 3A. Fall Impact Particle Burst (dust clouds + pebbles + shock ring + bonk rays) */}
      <div className={styles.fallFx}>
        <span className={styles.fallRing} />
        <i className={`${styles.cloudPuff} ${styles.fallCloud1}`} />
        <i className={`${styles.cloudPuff} ${styles.fallCloud2}`} />
        <i className={`${styles.cloudPuff} ${styles.fallCloud3}`} />
        <i className={`${styles.cloudPuff} ${styles.fallCloud4}`} />
        <i className={`${styles.cloudPuff} ${styles.fallCloud5}`} />
        <i className={`${styles.pebble} ${styles.fallPeb1}`} />
        <i className={`${styles.pebble} ${styles.fallPeb2}`} />
        <i className={`${styles.pebble} ${styles.fallPeb3}`} />
        <i className={`${styles.pebble} ${styles.fallPeb4}`} />
        <i className={`${styles.bonkRay} ${styles.bonkRayL}`} />
        <i className={`${styles.bonkRay} ${styles.bonkRayR}`} />
      </div>

      {/* 3B. Jump Takeoff Particle Burst (puffs + upward velocity streaks) */}
      <div className={styles.jumpTakeoffFx}>
        <i className={`${styles.cloudPuff} ${styles.takeoffCloud1}`} />
        <i className={`${styles.cloudPuff} ${styles.takeoffCloud2}`} />
        <i className={`${styles.cloudPuff} ${styles.takeoffCloud3}`} />
        <i className={`${styles.cloudPuff} ${styles.takeoffCloud4}`} />
        <i className={`${styles.speedLine} ${styles.speedLine1}`} />
        <i className={`${styles.speedLine} ${styles.speedLine2}`} />
        <i className={`${styles.speedLine} ${styles.speedLine3}`} />
      </div>

      {/* 3C. Jump Landing Particle Burst (heavier dust clouds + bounce pebbles + ring) */}
      <div className={styles.landFx}>
        <span className={styles.landRing} />
        <i className={`${styles.cloudPuff} ${styles.landCloud1}`} />
        <i className={`${styles.cloudPuff} ${styles.landCloud2}`} />
        <i className={`${styles.cloudPuff} ${styles.landCloud3}`} />
        <i className={`${styles.cloudPuff} ${styles.landCloud4}`} />
        <i className={`${styles.cloudPuff} ${styles.landCloud5}`} />
        <i className={`${styles.pebble} ${styles.landPeb1}`} />
        <i className={`${styles.pebble} ${styles.landPeb2}`} />
        <i className={`${styles.pebble} ${styles.landPeb3}`} />
        <i className={`${styles.pebble} ${styles.landPeb4}`} />
      </div>

      {/* 4. Main Articulated Male Field Technician (feet flush on bottom edge!) */}
      <div className={styles.techTrack}>
        <span className={styles.techShadow} />

        {/* Sprint trailing dust puffs kicking behind boots */}
        <div className={styles.sprintDust}>
          <i className={`${styles.sprintPuff} ${styles.sprintPuff1}`} />
          <i className={`${styles.sprintPuff} ${styles.sprintPuff2}`} />
          <i className={`${styles.sprintPuff} ${styles.sprintPuff3}`} />
        </div>

        <div className={styles.techBody}>
          {/* Speech Bubble 2 ("Yeh kaam bhi main hi karu?") */}
          <div className={styles.bubbleSarcastic}>
            <span>Yeh kaam bhi main hi karu?</span>
          </div>

          {/* Speech/Alert Bubble 3: "Salary Credited!" right ABOVE technician while checking phone */}
          <div className={styles.bankNotif}>
            <div className={styles.bankIconWrap}>
              <Landmark size={13} strokeWidth={2.1} />
            </div>
            <div className={styles.bankText}>
              <strong>Salary Credited!</strong>
              <span>A/C ••4821 · BC</span>
            </div>
            <span className={styles.bankPing} />
          </div>

          {/* Sparkle glint particles on evil smile */}
          <div className={styles.evilSparks}>
            <i className={styles.spark1} />
            <i className={styles.spark2} />
            <i className={styles.spark3} />
          </div>

          {/* Carried WorkPack stack (snaps in at grab apex, tucked during phone check, vanishes on throw!) */}
          <div className={styles.carriedStack}>
            <span className={styles.carriedBack} />
            <div className={styles.carriedFront}>
              <span className={styles.carriedNavy} />
              <span className={styles.carriedGreen} />
              <span className={styles.carriedLines} />
            </div>
          </div>

          {/* Detailed 3/4 Male Field Technician SVG */}
          <svg
            viewBox="0 0 112 136"
            className={styles.techSvg}
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            {/* Back leg — exact hip pivot (55, 76) + knee pivot (62, 102) */}
            <g className={styles.legR}>
              <path d="M55 76 L62 102" stroke="#1E293B" strokeWidth="11.5" strokeLinecap="round" strokeLinejoin="round" />
              <g className={styles.shinR}>
                <path d="M62 102 L65 123" stroke="#1E293B" strokeWidth="11.5" strokeLinecap="round" strokeLinejoin="round" />
                <path
                  d="M53 122.5 H69 C70.5 122.5 71.5 124 71.5 125.8 V129 H49.5 V126.2 C49.5 124.2 51 122.5 53 122.5 Z"
                  fill="#1C1917"
                  stroke="#161616"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
                <path d="M49 129.2 H72" stroke="#57534E" strokeWidth="1.5" strokeLinecap="round" />
              </g>
            </g>

            {/* Back arm — exact shoulder pivot (54, 53) + elbow pivot (43, 60) */}
            <g className={styles.armR}>
              <path d="M54 53 L43 60" stroke="#E2E2EA" strokeWidth="8.5" strokeLinecap="round" />
              <g className={styles.forearmR}>
                <path d="M43 60 L28 56.5" stroke="#DCAC8C" strokeWidth="6.4" strokeLinecap="round" />
                <circle cx="26.5" cy="56.2" r="4.3" fill="#DCAC8C" stroke="#161616" strokeWidth="1.5" />
              </g>
            </g>

            {/* Front leg — exact hip pivot (52, 76) + knee pivot (46, 103) */}
            <g className={styles.legL}>
              <path d="M52 76 L46 103" stroke="#334155" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="44" y="88" width="9" height="10" rx="1.5" fill="#273446" stroke="#161616" strokeWidth="1" opacity="0.7" />
              <path d="M49 81 L46 100" stroke="#64748B" strokeWidth="1.2" opacity="0.4" strokeLinecap="round" />
              <g className={styles.shinL}>
                <path d="M46 103 L44 123" stroke="#334155" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M45.5 104 L43 118" stroke="#64748B" strokeWidth="1.2" opacity="0.4" strokeLinecap="round" />
                <path
                  d="M31.5 122.5 H49 C50.8 122.5 52 124 52 126 V129.5 H28.5 V126.6 C28.5 124.3 29.8 122.5 31.5 122.5 Z"
                  fill="#292524"
                  stroke="#161616"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
                <path d="M31 126.2 H37.5" stroke="#78716C" strokeWidth="1.4" strokeLinecap="round" />
                <path d="M28 129.8 H52.5" stroke="#161616" strokeWidth="2.3" strokeLinecap="round" />
              </g>
            </g>

            {/* Torso */}
            <g>
              <path d="M41.5 74 H66.5 L68 83 H40 Z" fill="#334155" stroke="#161616" strokeWidth="1.8" strokeLinejoin="round" />
              <rect x="41" y="72.5" width="26" height="5" rx="1.5" fill="#18181C" />
              <rect x="43.5" y="73.3" width="6" height="3.4" rx="0.8" fill="#D6D6DF" />
              {/* Tool pouch + wrench */}
              <path d="M60 72 L60.8 66.5" stroke="#94A3B8" strokeWidth="2.2" strokeLinecap="round" />
              <circle cx="61" cy="65.5" r="2.2" fill="#94A3B8" stroke="#161616" strokeWidth="1" />
              <rect x="57.5" y="72" width="9" height="10" rx="2" fill="#292931" stroke="#161616" strokeWidth="1.5" />
              <rect x="59" y="74.2" width="6" height="1.8" rx="0.6" fill="#FFC233" />
              {/* Shirt */}
              <path d="M42.5 45 C42.5 41.8 45.5 39.8 54 39.8 C62.5 39.8 65.5 41.8 65.5 45 L66.5 72.5 H41.5 Z" fill="#F5F5FA" stroke="#161616" strokeWidth="2" strokeLinejoin="round" />
              <path d="M46.8 39.8 L53 47 L59.2 39.8" stroke="#161616" strokeWidth="1.6" fill="#FFFFFF" strokeLinejoin="round" />
              {/* Slate Utility Vest */}
              <path d="M42 46 L48 44 L51 50.5 V72.5 H41 Z" fill="#292931" stroke="#161616" strokeWidth="1.7" strokeLinejoin="round" />
              <path d="M66 46 L60 44 L56 50.5 V72.5 H67 Z" fill="#292931" stroke="#161616" strokeWidth="1.7" strokeLinejoin="round" />
              <rect x="41.5" y="60.5" width="9" height="3.2" rx="0.6" fill="#E2E8F0" />
              <rect x="56.5" y="60.5" width="10" height="3.2" rx="0.6" fill="#E2E8F0" />
              <rect x="41.5" y="64" width="9" height="1.5" rx="0.4" fill="#FFC233" />
              <rect x="56.5" y="64" width="10" height="1.5" rx="0.4" fill="#FFC233" />
              <rect x="42.8" y="48.5" width="2.6" height="10.5" rx="0.6" fill="#E2E8F0" opacity="0.88" />
              <rect x="61.8" y="48.5" width="2.6" height="10.5" rx="0.6" fill="#E2E8F0" opacity="0.88" />
              <rect x="57.5" y="52.5" width="5.8" height="4.2" rx="0.8" fill="#C82823" />
              <line x1="62" y1="52.5" x2="62.6" y2="48.5" stroke="#161616" strokeWidth="1.4" strokeLinecap="round" />
              <rect x="44.2" y="52.5" width="4.2" height="5.2" rx="1" fill="#18181C" />
            </g>

            {/* Head — exact neck pivot (54, 40) */}
            <g className={styles.techHead}>
              <rect x="49.2" y="34" width="9.8" height="9" rx="2.8" fill="#E4B290" stroke="#161616" strokeWidth="1.7" />
              <path d="M58 21 H67.2 C67.6 26.5 66 31.8 61.5 33.8 L57.5 31 Z" fill="#2B2625" stroke="#161616" strokeWidth="1.4" strokeLinejoin="round" />
              <path
                d="M42 22 C42 14.5 64.2 14.5 64.2 24.5 C64.2 31.8 59 37.8 52 37.8 C46.4 37.8 42.4 34.4 42.2 29.2 L40 27.1 C39.3 26.4 39.7 25.2 40.7 24.8 L42 24.2 Z"
                fill="#F1C3A2"
                stroke="#161616"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <path d="M56.2 21.8 H61.8 V28.5 C61.2 29.4 59.5 29.4 58.6 28.2 L56.8 25 Z" fill="#2B2625" />
              <circle cx="59.4" cy="27.2" r="2.7" fill="#E5B594" stroke="#161616" strokeWidth="1.4" />

              {/* Expression 1: Focused / Normal */}
              <g className={styles.faceNormal}>
                <path d="M43.8 22.8 Q46.6 21.2 49.8 22.2" stroke="#2B2625" strokeWidth="2" strokeLinecap="round" />
                <ellipse cx="47" cy="25.8" rx="1.8" ry="2.1" fill="#161616" />
                <circle cx="46.4" cy="25.1" r="0.6" fill="#FFFFFF" />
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

              {/* Expression 3: Looks straight at screen with exaggerated EVIL grin! */}
              <g className={styles.faceEvil}>
                {/* Twin sharp V-angled mischievous eyebrows */}
                <path d="M40.8 22.8 L44.4 24.4" stroke="#2B2625" strokeWidth="2.1" strokeLinecap="round" />
                <path d="M46.2 24.4 L52.0 21.8" stroke="#2B2625" strokeWidth="2.3" strokeLinecap="round" />
                {/* Far 3/4 eye peeking toward viewer */}
                <ellipse cx="42.7" cy="26.4" rx="1.6" ry="2.2" fill="#FFFFFF" stroke="#161616" strokeWidth="1.2" />
                <circle cx="43.1" cy="26.5" r="1.0" fill="#161616" />
                {/* Near eye staring directly out at the screen with golden glint */}
                <ellipse cx="48.0" cy="26.4" rx="2.4" ry="2.7" fill="#FFFFFF" stroke="#161616" strokeWidth="1.3" />
                <circle cx="48.4" cy="26.5" r="1.35" fill="#161616" />
                <circle cx="47.8" cy="25.6" r="0.65" fill="#FFC233" />
                {/* Huge cheeky toothy evil grin toward the camera */}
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

              {/* Yellow Safety Hard Hat */}
              <path d="M38.2 20.2 C38.2 9.2 66.8 9.2 66.8 20.2 Z" fill="#FFC233" stroke="#161616" strokeWidth="1.9" strokeLinejoin="round" />
              <path d="M49.2 10.6 C51 9.1 54.4 9.1 56.2 10.6 L56.8 19.6 H48.6 Z" fill="#FFD15C" stroke="#161616" strokeWidth="1.2" />
              <path d="M43.5 15.2 C45.5 12.6 47.8 12.1 48.8 12.1" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" opacity="0.72" />
              <path
                d="M32.2 20.2 C34.8 18.8 39.5 19.2 41.8 19.6 H67.2 C68.6 19.6 69.2 20.9 68.1 21.9 H32.6 C31.4 21.9 31.1 20.8 32.2 20.2 Z"
                fill="#EF9E02"
                stroke="#161616"
                strokeWidth="1.75"
                strokeLinejoin="round"
              />
              <path d="M42 22.4 H63.8" stroke="#161616" strokeWidth="1" opacity="0.16" />
            </g>

            {/* Front arm — exact shoulder pivot (52, 51) + elbow pivot (45.5, 59) + glowing phone */}
            <g className={styles.armL}>
              <path d="M52 51 L46 58.5" stroke="#FFFFFF" strokeWidth="9.5" strokeLinecap="round" />
              <path d="M52 51 L46 58.5" stroke="#161616" strokeWidth="1.8" strokeLinecap="round" />
              <path d="M52 51 L46 58.5" stroke="#FFFFFF" strokeWidth="6.4" strokeLinecap="round" />
              <g className={styles.forearmL}>
                <path d="M45 59.5 L28 58.8" stroke="#F1C3A2" strokeWidth="6.4" strokeLinecap="round" />
                <path d="M45 59.5 L28 58.8" stroke="#161616" strokeWidth="1.6" strokeLinecap="round" opacity="0.22" />
                <line x1="43.8" y1="55.6" x2="46.2" y2="62.2" stroke="#161616" strokeWidth="1.6" strokeLinecap="round" />
                <circle cx="25.5" cy="58.5" r="4.8" fill="#F1C3A2" stroke="#161616" strokeWidth="1.6" />

                {/* Smartphone held in hand during Salary Credited check (67.5%–78.2%) */}
                <g className={styles.phoneProp}>
                  <rect x="14" y="42" width="13" height="21" rx="2.5" fill="#18181C" stroke="#161616" strokeWidth="1.4" />
                  <rect x="15.8" y="44.2" width="9.4" height="15.2" rx="1.2" fill="#ECFDF5" />
                  <rect x="17" y="46.5" width="7" height="3.2" rx="0.8" fill="#059669" />
                  <line x1="17.2" y1="52.5" x2="23.8" y2="52.5" stroke="#34D399" strokeWidth="1.1" strokeLinecap="round" />
                  <line x1="17.2" y1="55.2" x2="22" y2="55.2" stroke="#6EE7B7" strokeWidth="1.1" strokeLinecap="round" />
                  <circle cx="20.5" cy="61" r="0.8" fill="#52525B" />
                </g>
              </g>
            </g>
          </svg>
        </div>
      </div>
    </div>
  );
}
