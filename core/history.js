// Store JSON snapshots only. Decoded PCM is immutable and stays in the asset map.
export function history(initial, changed) {
  let project = initial;
  const past = [],
    future = [];
  const snapshot = () => structuredClone(project);
  function swap(source, dest, verb) {
    if (!source.length) return;
    const { data, label } = source.pop();
    dest.push({ data: project, label });
    project = data;
    changed(verb + label);
  }
  return {
    get project() {
      return project;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    commit(label, fn) {
      const data = snapshot();
      try {
        fn(project);
      } catch (e) {
        project = data;
        throw e;
      }
      if (JSON.stringify(data) === JSON.stringify(project)) return;
      past.push({ label, data });
      if (past.length > 70) past.shift();
      future.length = 0;
      changed();
    },
    undo: () => swap(past, future, 'Undid '),
    redo: () => swap(future, past, 'Redid '),
    replace(p) {
      project = p;
      past.length = future.length = 0;
    },
  };
}
