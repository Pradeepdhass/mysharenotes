export default function StatsCard({ title, value, subtitle, icon: Icon, accent = 'primary' }) {
  return (
    <article className="stats-card">
      <div className="stats-card-header">
        <span className="stats-label">{title}</span>
        <span className={`stats-icon stats-icon-${accent}`} aria-hidden="true">
          <Icon size={18} />
        </span>
      </div>
      <div className="stats-value">{value}</div>
      {subtitle && <p className="stats-subtitle">{subtitle}</p>}
    </article>
  );
}
