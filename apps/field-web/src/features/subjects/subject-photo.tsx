import { useEffect, useRef } from 'react';
import styles from './subjects.module.css';

/** The photo from memory; its object URL lives no longer than the image on screen (FR-1009). */
export function SubjectPhoto({ photo, alt }: { readonly photo: Blob; readonly alt: string }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const image = ref.current;
    const url = URL.createObjectURL(photo);
    if (image) image.src = url;
    return () => {
      image?.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [photo]);
  return <img ref={ref} className={styles.photo} alt={alt} />;
}
