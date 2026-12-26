export default function Loading() {
  return (
    <div
      role="status"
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
      <div
        style={{
          height: 'var(--header-height)',
          backgroundColor: 'var(--bg-header)',
          borderBottom: '1px solid var(--neutral-1)',
        }}
      />
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        <div
          style={{
            width: 'var(--left-rail-width)',
            backgroundColor: 'var(--bg-panel)',
            borderRight: '1px solid var(--neutral-1)',
          }}
        />
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '14px',
          }}
        >
          Loading PDFpack…
        </div>
        <div
          style={{
            width: 'var(--right-panel-width)',
            backgroundColor: 'var(--bg-panel)',
            borderLeft: '1px solid var(--neutral-1)',
          }}
        />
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
