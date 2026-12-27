'use client';

import React from 'react';
import { Landmark } from 'lucide-react';
import {
  DUST_MOTES,
  FALL_DROPLETS,
  LAND_DROPLETS,
  PUDDLES,
  TAKEOFF_DROPLETS,
} from './technicianParticles';
import { PeekTechnicianSvg, TechnicianFigure } from './technicianRig';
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
 * of the login showcase stage, upgraded with cinematic SVG/CSS rendering:
 *  - PBR Materials: layered clearcoat ABS, brushed steel, hi-vis reflective strips, leather & cotton
 *  - Soft Shadows: grounded two-layer contact AO core + directional soft penumbra
 *  - HDRI Lighting: unified cool overcast key + warm amber bounce + sky rim highlights
 *  - Planar Reflection: wet-floor puddle plane with real-time pose-synced mirrored technician
 *  - Volumetric Fog: diagonal light shafts, horizon mist, and floating dust motes
 *  - Particle System: floating motes, impact water crowns, puddle ripples & sprint spray
 *  - Color Grading: scoped split-tone film grade, optical vignette & subtle static grain
 */
export function TechnicianComedy() {
  return (
    <div className={styles.comedyStage} aria-hidden="true">
      {/* 1. Volumetric Fog & Atmospheric Light Beams Layer */}
      <div className={styles.atmosphereLayer}>
        <div className={styles.horizonMist} />
        <div className={`${styles.lightBeam} ${styles.lightBeamPrimary}`} />
        <div className={`${styles.lightBeam} ${styles.lightBeamAmber}`} />
        <div className={`${styles.lightBeam} ${styles.lightBeamCool}`} />
        <div className={styles.phoneAtmosphereSpill} />
        {DUST_MOTES.map((m) => (
          <i
            key={m.id}
            className={styles.dustMote}
            style={
              {
                left: `${m.leftPct}%`,
                bottom: `${m.bottomPx}px`,
                width: `${m.sizePx}px`,
                height: `${m.sizePx}px`,
                animationDelay: `${m.delayS}s`,
                animationDuration: `${m.durationS}s`,
                '--mx': `${m.driftX}px`,
                '--my': `${m.driftY}px`,
                '--mo': m.opacity,
              } as React.CSSProperties
            }
          />
        ))}
      </div>

      {/* 2. Wet Floor Horizon & Planar Reflection Puddles */}
      <div className={styles.wetFloor}>
        <div className={styles.wetHorizonEdge} />
        {PUDDLES.map((p) => (
          <span
            key={p.id}
            className={`${styles.puddle} ${
              p.tint === 'amber'
                ? styles.puddleAmber
                : p.tint === 'crimson'
                  ? styles.puddleCrimson
                  : styles.puddleCool
            }`}
            style={{
              left: `${p.leftPct}%`,
              bottom: `${p.bottomPx}px`,
              width: `${p.widthPx}px`,
              height: `${p.heightPx}px`,
            }}
          />
        ))}
      </div>

      {/* 3. Falling Papers Layer (independent of technician exit so papers keep falling!) */}
      <div className={styles.papersLayer}>
        {TOSSED_PAPERS.map((p) => (
          <div
            key={p.id}
            className={`${styles.tossPaper} ${p.cls} ${
              p.variant === 'cover'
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

      {/* 5. Right-Edge Head + Palm Peek (exact 1:1 PBR scale from TechnicianFigure) */}
      <div className={styles.peekActor}>
        <div className={styles.bubblePeek}>
          <span>Aur kitna time lagega?</span>
        </div>
        <PeekTechnicianSvg />
      </div>

      {/* 6A. Fall Impact Particle Burst (water crown + droplets + ripples + dust + bonk rays) */}
      <div className={styles.fallFx}>
        <span className={styles.fallRing} />
        <span className={`${styles.waterRipple} ${styles.fallWaterRipple}`} />
        <i className={`${styles.cloudPuff} ${styles.fallCloud1}`} />
        <i className={`${styles.cloudPuff} ${styles.fallCloud2}`} />
        <i className={`${styles.cloudPuff} ${styles.fallCloud3}`} />
        <i className={`${styles.cloudPuff} ${styles.fallCloud4}`} />
        <i className={`${styles.cloudPuff} ${styles.fallCloud5}`} />
        {FALL_DROPLETS.map((d) => (
          <i
            key={d.id}
            className={`${styles.waterDrop} ${styles.fallWaterDrop}`}
            style={
              {
                left: `${d.leftPx}px`,
                width: `${d.sizePx}px`,
                height: `${d.sizePx * 1.35}px`,
                '--wx': `${d.dxPx}px`,
                '--wy': `${d.dyPx}px`,
              } as React.CSSProperties
            }
          />
        ))}
        <i className={`${styles.pebble} ${styles.fallPeb1}`} />
        <i className={`${styles.pebble} ${styles.fallPeb2}`} />
        <i className={`${styles.pebble} ${styles.fallPeb3}`} />
        <i className={`${styles.pebble} ${styles.fallPeb4}`} />
        <i className={`${styles.bonkRay} ${styles.bonkRayL}`} />
        <i className={`${styles.bonkRay} ${styles.bonkRayR}`} />
      </div>

      {/* 6B. Jump Takeoff Particle Burst (spray droplets + puddle ring + speed lines) */}
      <div className={styles.jumpTakeoffFx}>
        <span className={`${styles.waterRipple} ${styles.takeoffWaterRipple}`} />
        <i className={`${styles.cloudPuff} ${styles.takeoffCloud1}`} />
        <i className={`${styles.cloudPuff} ${styles.takeoffCloud2}`} />
        <i className={`${styles.cloudPuff} ${styles.takeoffCloud3}`} />
        <i className={`${styles.cloudPuff} ${styles.takeoffCloud4}`} />
        {TAKEOFF_DROPLETS.map((d) => (
          <i
            key={d.id}
            className={`${styles.waterDrop} ${styles.takeoffWaterDrop}`}
            style={
              {
                left: `${d.leftPx}px`,
                width: `${d.sizePx}px`,
                height: `${d.sizePx * 1.35}px`,
                '--wx': `${d.dxPx}px`,
                '--wy': `${d.dyPx}px`,
              } as React.CSSProperties
            }
          />
        ))}
        <i className={`${styles.speedLine} ${styles.speedLine1}`} />
        <i className={`${styles.speedLine} ${styles.speedLine2}`} />
        <i className={`${styles.speedLine} ${styles.speedLine3}`} />
      </div>

      {/* 6C. Jump Landing Particle Burst (heavy splash crown + ripples + dust + pebbles) */}
      <div className={styles.landFx}>
        <span className={styles.landRing} />
        <span className={`${styles.waterRipple} ${styles.landWaterRipple}`} />
        <i className={`${styles.cloudPuff} ${styles.landCloud1}`} />
        <i className={`${styles.cloudPuff} ${styles.landCloud2}`} />
        <i className={`${styles.cloudPuff} ${styles.landCloud3}`} />
        <i className={`${styles.cloudPuff} ${styles.landCloud4}`} />
        <i className={`${styles.cloudPuff} ${styles.landCloud5}`} />
        {LAND_DROPLETS.map((d) => (
          <i
            key={d.id}
            className={`${styles.waterDrop} ${styles.landWaterDrop}`}
            style={
              {
                left: `${d.leftPx}px`,
                width: `${d.sizePx}px`,
                height: `${d.sizePx * 1.35}px`,
                '--wx': `${d.dxPx}px`,
                '--wy': `${d.dyPx}px`,
              } as React.CSSProperties
            }
          />
        ))}
        <i className={`${styles.pebble} ${styles.landPeb1}`} />
        <i className={`${styles.pebble} ${styles.landPeb2}`} />
        <i className={`${styles.pebble} ${styles.landPeb3}`} />
        <i className={`${styles.pebble} ${styles.landPeb4}`} />
      </div>

      {/* 7. Main Articulated Male Field Technician (grounded on wet-floor plane) */}
      <div className={styles.techTrack}>
        {/* Two-layer soft contact shadow: wide directional penumbra + tight AO core */}
        <span className={styles.techShadowPenumbra} />
        <span className={styles.techShadow} />

        {/* Live pose-synced Planar Reflection on wet puddles */}
        <div className={styles.techReflectionWrap}>
          <div className={styles.techReflectionBody}>
            <TechnicianFigure prefix="tc-refl" className={styles.techReflectionSvg} isReflection />
          </div>
        </div>

        {/* Sprint trailing dust & water rooster-tail spray behind boots */}
        <div className={styles.sprintDust}>
          <i className={`${styles.sprintPuff} ${styles.sprintPuff1}`} />
          <i className={`${styles.sprintPuff} ${styles.sprintPuff2}`} />
          <i className={`${styles.sprintPuff} ${styles.sprintPuff3}`} />
          <i className={`${styles.sprintDrop} ${styles.sprintDrop1}`} />
          <i className={`${styles.sprintDrop} ${styles.sprintDrop2}`} />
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

          {/* Carried WorkPack stack (PBR paper bevel + vest contact AO shadow) */}
          <div className={styles.carriedStack}>
            <span className={styles.carriedBack} />
            <div className={styles.carriedFront}>
              <span className={styles.carriedNavy} />
              <span className={styles.carriedGreen} />
              <span className={styles.carriedLines} />
            </div>
          </div>

          <TechnicianFigure prefix="tc-main" className={styles.techSvg} />
        </div>
      </div>

      {/* 8. Foreground Low Mist + Scoped Cinematic Color Grading & Optical Vignette */}
      <div className={styles.foregroundMist} />
      <div className={styles.colorGradeLayer} />
      <div className={styles.filmGrainLayer} />
    </div>
  );
}
