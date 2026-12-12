// The guides in one department folder, using the vault's own index rows. Your
// department's folder also carries what is shared with all crew underneath, so
// a new joiner finds everything meant for them in one place.

import React, { useState } from 'react';
import Icon from '../../../components/AppIcon';
import { ALL_CREW, guidesInFolder, kindLabel, searchGuides } from './guideModel';
import { fmtDate } from './guides';
import './guides.css';

const GuideList = ({ guides, dept, canAdd, onOpen }) => {
  const [query, setQuery] = useState('');
  const main = guidesInFolder(guides, dept);
  const shared = dept === ALL_CREW ? [] : guidesInFolder(guides, ALL_CREW).filter((g) => g.department_id !== dept);
  const shownMain = searchGuides(main, query);
  const shownShared = searchGuides(shared, query);

  const row = (g, i) => (
    <button type="button" key={g.id} className="vd-idx-row" onClick={() => onOpen(g)}>
      <span className="vd-idx-num">{String(i + 1).padStart(2, '0')}</span>
      <span className="vd-idx-nm">{g.title}</span>
      <span className="vd-idx-lead" />
      <span className="vd-idx-rt">
        {g.status === 'draft' && <span className="gd-draft">Draft</span>}
        <span className="vd-linkmeta">{kindLabel(g.kind)}</span>
        <span className="vd-size gd-date">{fmtDate(g.updated_at)}</span>
      </span>
      <Icon name="ChevronRight" size={15} className="vd-idx-go" />
    </button>
  );

  if (!main.length && !shared.length) {
    return (
      <div className="vd-empty">
        <Icon name="BookOpen" size={26} />
        <p>No guides here yet.</p>
        <span>{canAdd ? 'Add a handbook, SOP or quick guide with New guide.' : 'Your head of department can add them.'}</span>
      </div>
    );
  }

  return (
    <>
      <label className="gd-search">
        <Icon name="Search" size={15} />
        <input type="search" value={query} placeholder="Search guides" aria-label="Search guides" onChange={(e) => setQuery(e.target.value)} />
      </label>
      {shownMain.length > 0 && <div className="vd-idx">{shownMain.map(row)}</div>}
      {shownShared.length > 0 && (
        <div className="vd-idx vd-idx-loose">
          <div className="vd-idx-head"><span className="t">For all crew</span><span className="c">{shownShared.length}</span></div>
          {shownShared.map(row)}
        </div>
      )}
      {!shownMain.length && !shownShared.length && <div className="vd-empty-inline">Nothing matches “{query}”.</div>}
    </>
  );
};

export default GuideList;
