import { SeedSproutLoader } from '../components/ui/CreativeLoaders';

export default function Loading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading workspace"
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--canvas)',
        color: 'var(--muted)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      <span className="sr-only">Loading PDFpack</span>
      <div
        style={{
          height: 'var(--header-height)',
          backgroundColor: 'var(--bg-header)',
          borderBottom: '1px solid var(--neutral-1)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 20px',
          gap: '16px',
        }}
      >
        <div className="orient-skeleton-line" style={{ width: '132px', height: '24px' }} />
        <div className="orient-skeleton-line" style={{ width: '320px', maxWidth: '40%', height: '34px', borderRadius: 'var(--radius-sm)' }} />
        <div className="orient-skeleton-line" style={{ width: '148px', height: '34px', borderRadius: 'var(--radius-sm)' }} />
      </div>
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        <div
          style={{
            width: 'var(--left-rail-width)',
            backgroundColor: 'var(--bg-panel)',
            borderRight: '1px solid var(--neutral-1)',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <div className="orient-skeleton-line" style={{ width: '55%', height: '14px' }} />
          <div className="orient-skeleton-block" style={{ flex: '0 0 116px', borderRadius: 'var(--radius-sm)' }} />
          <div className="orient-skeleton-block" style={{ flex: '0 0 116px', borderRadius: 'var(--radius-sm)' }} />
        </div>
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '32px',
          }}
        >
          <div
            className="orient-skeleton-block"
            style={{
              width: 'min(520px, 80%)',
              height: 'min(640px, 82%)',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--neutral-1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <SeedSproutLoader
              size="lg"
              layout="stack"
              statusText="Growing ideas..."
              style={{ color: 'var(--primary)' }}
            />
          </div>
        </div>
        <div
          style={{
            width: 'var(--right-panel-width)',
            backgroundColor: 'var(--bg-panel)',
            borderLeft: '1px solid var(--neutral-1)',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <div className="orient-skeleton-line" style={{ width: '48%', height: '14px' }} />
          <div className="orient-skeleton-block" style={{ flex: '0 0 76px', borderRadius: 'var(--radius-sm)' }} />
          <div className="orient-skeleton-block" style={{ flex: '0 0 76px', borderRadius: 'var(--radius-sm)' }} />
          <div className="orient-skeleton-block" style={{ flex: '0 0 76px', borderRadius: 'var(--radius-sm)' }} />
        </div>
      </div>
      <div
        style={{
          height: 'var(--footer-height)',
          backgroundColor: 'var(--bg-header)',
          borderTop: '1px solid var(--neutral-1)',
        }}
      />
    </div>
  );
}
