/** A value nobody knows: never shown as zero, and read out as unknown. */
export default function Unknown() {
  return (
    <span title="Unknown" role="img" aria-label="Unknown">
      –
    </span>
  );
}
