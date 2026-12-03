export default function HeaderArrow({ back = false }: { back?: boolean }) {
  return (
    <svg className="header-arrow" aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={back ? "M13 8H3m0 0 4-4M3 8l4 4" : "M4 12l8-8m0 0H5m7 0v7"} />
    </svg>
  );
}
