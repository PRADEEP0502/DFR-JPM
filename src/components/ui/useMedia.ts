import { useEffect, useState } from 'react';

/** Same condition as the Tailwind screen `wide`. */
export const WIDE = '(min-width: 1401px), (min-width: 1024px) and (pointer: fine)';
export const TABLET_UP = '(min-width: 768px)';

export const useMedia = (query: string): boolean => {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatches(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return matches;
};
