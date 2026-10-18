'use client';

import React from 'react';
import { Cpu, Radio, Shield, Command } from 'lucide-react';

export const FooterStatusBar: React.FC = () => {
  return (
    <footer
      style={{
        height: 'var(--footer-height)',
        backgroundColor: '#070a12',
        borderTop: '1px solid var(--border-hairline)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 16px',
        fontSize: '11px',
        color: 'var(--text-tertiary)',
        userSelect: 'none',
        zIndex: 20,
      }}
    >
      {/* Left: Engine & Worker Telemetry */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10b981' }} />
          <span style={{ color: 'var(--text-secondary)' }}>Job #4f8a-98</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Cpu size={12} color="#38bdf8" />
          <span>RAM Headroom: 4.2GB / 8GB tmpfs</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Radio size={12} color="#10b981" />
          <span>SSE Stream: Connected</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Shield size={12} color="#f59e0b" />
          <span style={{ color: '#f59e0b' }}>Fail-Closed Axiom Active</span>
        </div>
      </div>

      {/* Right: Keyboard Shortcuts Guide */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontFamily: 'var(--font-mono)' }}>
        <span>[J/K] Jump Hit</span>
        <span>[Space] Select Sheet</span>
        <span>[E] Export Pack</span>
      </div>
    </footer>
  );
};
