// Small pen drawings in the corner of each student's page. Decorative only.
// Pick by position so even siblings with identical names get different drawings.
const sketches = [
  // Saturn
  <>
    <path fill="var(--wash)" d="M88 41C86 18 54 12 39 32c-17 22 5 51 30 43 13-4 23-19 19-34Z" />
    <path d="M43 61C19 73 8 70 19 59c4-5 9-8 16-13m52-12c27-12 34-6 12 10-17 13-43 25-62 31-28 8-31 0-24-9M28 68c20-6 64-27 76-38M43 43c1-6 7-12 12-13m-8 19 2-3m14 20 10-5M23 17l2 7 7 1-6 3-1 7-3-6-7-1 7-3zM93 63l2 6 5 1-5 2-1 6-2-5-5-2 5-2zM71 10l1 2m39 42 1 1M16 45l1-1" />
  </>,
  // Paper plane
  <>
    <path fill="var(--wash)" d="M36 30Q73 23 114 11L91 65 70 49 55 62l2-23Z" />
    <path d="M38 30q13 3 19 9l55-27-47 33-10 16m10-16 25 19m2-9 10-25M25 25l-9-4m10 10-14 1m16 5-6 4" />
    <path stroke-dasharray="4 5" d="M5 78c15-2 17-22 33-17s-2 22-8 12 10-21 21-22" />
  </>,
  // A daisy
  <>
    <path d="M56 83c-1-10 0-24 5-34M52 79C40 79 29 70 28 60c10 1 22 7 24 19Zm6-8c9-16 16-19 30-19-4 13-17 19-30 19ZM38 67l16 13m8-11 15-10" />
    <path fill="var(--wash)" d="M55 29C40 5 56 2 63 23 68 0 85 8 72 27c20-17 28-1 6 6 24 2 18 18-4 8 17 19-1 24-8 4-5 19-20 16-11-3-22 15-27-3-5-6-21-7-11-21 5-7Z" />
    <path d="M58 30c-5 5 2 13 9 10s6-13-2-13q-4 0-7 3Zm44-9 2 7 6 1-6 2-1 6-2-6-6-2 6-1Zm-8 46 5 3m-9 1 3 5M25 40l-6 2m9 5-4 5" />
  </>,
  // Kite
  <>
    <path fill="var(--wash)" d="M47 25 92 10l13 37-44 19Z"/>
    <path d="M91 11Q73 39 61 66M47 25l58 22M58 63 45 29m16 37C39 95 20 45 7 77M23 64l-6-8-3 7 9 1 7 5 1-7-8 2Zm23 10-2-9-6 6 8 3 4 7 5-8-9 1ZM36 34l-16 6m23 1-9 5m66 16-14 8m13-2-5 4" />
  </>,
  // Sailboat
  <>
    <path fill="var(--wash)" d="M23 62q25 3 77-4L85 74l-47 2Z M61 14 31 56l29-2Z" />
    <path d="M61 8c0 14 2 39 0 53m1-51 16 5-15 4m4 4q10 10 21 28l-21 2Zm-34 43 47-3M14 77q11 8 21 0 11 9 23 0 11 7 21-1 9 6 20-2m-56 11q6 4 13 0m14 1 10-1M9 31q9-2 13 5 0-8 8-10m63-4q7-1 9 4 1-6 8-6" />
  </>,
  // Mountain trail
  <>
    <path fill="var(--wash)" d="m9 74 36-53 19 28 17-22 30 43Q67 76 9 74Z" />
    <path d="m31 42 9-1 4 8 5-10 9 1m14 1 8-3 6 6 2-6M46 72l17-23m-33 9-6 9m15-8-5 9m32-6 7-8M56 17C53 5 79 3 76 21q-4 11-15 6m3-23V2M49 9l-6-3m40 9 7-2M12 24q8 0 10 5 1-7 8-10M18 79l42-1m8 1 19-1" />
  </>,
  // Crescent moon
  <>
    <path fill="var(--wash)" d="M79 13c-21 7-22 39 8 45q6 1 12-2c-19 38-76 18-65-21C39 17 61 6 79 13Z" />
    <path d="m89 20 2 10 9 3-9 2-4 9-1-10-8-4 9-1ZM23 42l2 6 7 2-6 2-3 6-2-6-6-3 6-1ZM35 16l-3-6m-3 11-7-4m80 26h3m-49 20 2 2q4 3 9 3" />
  </>,
  // Pear
  <>
    <path fill="var(--wash)" d="M54 24c-12 3-10 16-18 25C19 70 42 82 58 80c21 3 44-10 25-31-11-11-9-29-29-25Z"/>
    <path d="M57 28Q58 10 68 6m-9 15Q39 3 29 10q12 16 30 11Zm6-5q10-11 23-5-10 12-23 5ZM41 55q-5 6-2 10m6 5 2 1M94 34l8-6m-5 13 11-2M28 35l-9-4m8 11-5 2" />
  </>,
  // A snail carrying its spiral
  <>
    <path fill="var(--wash)" d="M31 64C5 25 64 4 71 41q3 14-7 21-13 9-33 2Z"/>
    <path d="M30 63q-6 5-15 6 5 6 28 6l36-1c10 0 16-7 18-18 15-11-1-25-13-15-7 5-4 10-9 16q-5 6-14 7M44 46c1 7 12 4 10-3-4-14-23-5-16 10 5 10 24 7 25-6M86 38l-3-12m15 13 6-11M83 25c-6 2-6-8 0-6q5 3 0 6Zm22 3c-5 0-4-8 1-6q5 4-1 6ZM99 49l-6 1m-6-4h1M8 59l9-3m-5-7 4 1" />
  </>,
  // Hot air balloon
  <>
    <path fill="var(--wash)" d="M51 64C42 52 15 33 39 14c17-14 53-6 48 19-3 14-15 22-21 31Z"/>
    <path d="M57 8Q31 24 55 63m6-55q22 15 1 55M34 42q23 7 48-2M29 30q30 6 57-2M52 65l2 7m10-8-1 8m-12 0 15-1-2 10-11 1ZM101 38l8-2M99 45l5 1M12 64h24m-21-1c-1-8 9-10 12-5q7-1 6 5" />
  </>,
];

export function StudentSketch({ index }: { index: number }) {
  return (
    <svg className="student-sketch" viewBox="0 0 120 90" fill="none" stroke="currentColor"
      stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      {sketches[index % sketches.length]}
    </svg>
  );
}
