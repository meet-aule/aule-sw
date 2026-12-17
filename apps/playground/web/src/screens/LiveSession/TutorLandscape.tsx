/** The sky extends behind the title. The ground stays under the mascot's feet as the card narrows. */
export function TutorLandscape() {
  return (
    <svg className="tutor-landscape" aria-hidden="true" focusable="false"
         viewBox="0 -52 180 132" preserveAspectRatio="xMidYMax slice" shape-rendering="crispEdges">
      <path fill="#ccefff" d="M0-52h180V80H0z" />
      <path fill="#dff7ff" d="M0 15h24v3h36v2h35v-2h34v-3h51v36H0z" />
      <path fill="#f2fcff" d="M0 24h44v4h85v-3h51v28H0z" />

      {/* Sun and clouds */}
      <g className="tutor-sun" transform="translate(-5 3)">
        <path fill="#ffca50" d="M132 2h8v2h3v3h2v8h-2v3h-3v2h-8v-2h-3v-3h-2V7h2V4h3z" />
        <path fill="#ffe781" d="M132 2h8v2h2v3h1v5h-2v3h-3v2h-6v-2h-3V7h1V4h2z" />
        <path fill="#fff7bd" d="M132 5h4v2h-3v3h-2V7h1z" />
        <path fill="#ffca50" d="M135-2h2v2h-2zM135 23h2v3h-2zM120 10h4v2h-4zM148 10h4v2h-4zM124 0h2v2h2v2h-2V2h-2zM146 0h2v2h-2v2h-2V2h2zM126 18h2v2h-2v2h-2v-2h2z" />
      </g>
      <path fill="#fff" d="M17 11h4V8h5V4h4V1h11v3h4v4h6v3h5v3H17zM138 18h6v-3h7v-3h5V9h10v3h5v3h9v6h-42z" />
      <path fill="#e9faff" d="M26 12h8v-2h6V8h5v2h5v2h6v2H26zM144 19h13v-2h7v-2h7v2h9v4h-36z" />

      {/* Snow, foothills and meadow */}
      <path fill="#a3d5df" d="M0 24h10v3h6v3h10v3h15v-3h7v-4h5v-4h7v4h4v3h6v4h8v4h24v-4h6v-4h5v-3h6v3h5v3h7v3h21v-4h6v-3h7v-4h7v-4h8v38H0z" />
      <path fill="#78bdc6" d="M0 38h12v-3h6v-4h5v-4h4v-4h4v-4h6v4h4v4h4v4h5v4h6v3h9v4h51v-3h7v-4h5v-3h5v-4h4v-4h6v4h4v4h4v4h6v3h10v-3h13v20H0z" />
      <path fill="#fff" d="M23 27h4v-4h4v-4h6v4h4v4h4v4h-6v-3h-4v4h-4v-5h-3v3h-5zM128 32h5v-4h4v-4h6v4h4v4h4v4h-5v-3h-5v-3h-3v4h-5v2h-5z" />
      <path fill="#59ae9c" d="M0 31h10v4h9v3h13v3h15v-3h7v-2h8v3h6v3h9v3h29v-3h9v-3h8v2h10v-3h8v3h13v-4h6v-4h5v-3h9v-2h6v32H0z" />
      <path fill="#80ca88" d="M0 40h15v-2h11v3h10v3h19v2h16v2h40v-3h18v-2h12v-3h7v-2h11v3h8v-2h13v39H0z" />
      <path fill="#b6e88c" d="M0 51h15v-3h15v2h14v-2h18v-2h12v-1h34v1h14v2h19v1h13v-2h26v33H0z" />
      <path fill="#94d77b" d="M0 59h12v3h13v4h14v3h28v3h43v-3h24v-3h14v-4h12v-4h20v22H0z" />
      <path fill="#77c480" d="M0 68h9v-3h7v4h6v3h10v3h8v3h12v2H0zM180 64h-8v4h-9v3h-8v4h-9v3h-14v2h48z" />
      <path fill="#70bc73" d="M71 48h7v-1h24v1h7v2h-7v1H78v-1h-7zM41 55h6v2h-6zM31 64h5v2h-5zM140 54h5v2h-5zM151 68h7v2h-7zM51 49h3v2h-3z" />
      <path fill="#439770" d="M26 51h2v5h3v-2h2v3h-5v2h-2zM149 50h2v7h-2v-2h-4v-3h2v1h2zM38 68h2v4h3v-2h2v3h-7zM158 45h2v3h2v-5h2v5h2v-3h2v5h-10zM16 58h2v3h2v-5h2v7h-6z" />
      <path fill="#fff" d="M25 45h4v2h2v4h-2v2h-4v-2h-2v-4h2zM148 44h4v2h2v4h-2v2h-4v-2h-2v-4h2zM38 64h2v2h2v2h-2v2h-2v-2h-2v-2h2z" />
      <path fill="#ffb63d" d="M25 48h4v2h-4zM149 47h2v2h-2zM38 66h2v2h-2zM156 59h3v3h-3zM143 70h3v3h-3z" />
    </svg>
  );
}
