import type { Alert } from '@sar/contracts';

/** The text of an `sos` or `critical-finding` alert and the texts added to it (FR-806 AC 3), each on its own line. */
export function AlertTexts({ alert }: { alert: Alert }) {
  const texts = [
    ...(alert.text ? [alert.text] : []),
    ...(alert.addedTexts ?? []).map((added) => added.text),
  ];
  return texts.map((text, index) => (
    <div key={index}>
      <bdi>{text}</bdi>
    </div>
  ));
}
