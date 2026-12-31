import { Birds, Scenery } from "../../components/Scenery/Scenery.tsx";

/** The sky extends behind the title. The ground stays under the mascot's feet as the card narrows. */
export function TutorLandscape() {
  return (
    <Scenery className="tutor-landscape" viewBox="0 -52 180 132">
      <Mountains />
      <Dawn />
      <Forest />
      <River />
      <Night />
    </Scenery>
  );
}

function Mountains() {
  return (
    <g className="tutor-mountains">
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
      <g className="tutor-sky">
        <g className="scenery-clouds">
          <path fill="#fff" d="M17 11h4V8h5V4h4V1h11v3h4v4h6v3h5v3H17zM138 18h6v-3h7v-3h5V9h10v3h5v3h9v6h-42z" />
          <path fill="#e9faff" d="M26 12h8v-2h6V8h5v2h5v2h6v2H26zM144 19h13v-2h7v-2h7v2h9v4h-36z" />
        </g>
      </g>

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
      <path className="scenery-motes" fill="#fffbd1" d="M20 51h2v2h-2zM47 40h1v1h-1zM138 47h2v2h-2zM155 66h1v1h-1z" />
    </g>
  );
}

function Dawn() {
  return (
    <g className="tutor-dawn">
      <path fill="#ffdfca" d="M0-52h180V80H0z" />
      <path fill="#ffbeac" d="M0 4h180v52H0z" />
      <path fill="#ffd194" d="M0 18h180v31H0z" />
      <path fill="#ffe8aa" d="M0 26h180v23H0z" />
      <path className="tutor-sun" fill="#fff5c2" d="M119 4h14v3h5v5h3v14h-3v5h-5v3h-14v-3h-5v-5h-3V12h3V7h5z" />
      <path fill="#fff0dc" d="M0 15h22v-3h9V9h15v3h6v3h13v3H0zM101 23h18v2h-18zM133 16h16v-3h11v-3h20v9h-47z" />
      <path fill="#ee988d" d="M0 23h18v-3h12v2h9v3h12v3h10v3h51v-3h17v-3h11v-3h25v2h15v42H0z" />
      <path fill="#c57887" d="M0 28h26v3h16v3h17v3h48v-2h12v-3h10v-3h13v-2h25v3h13v40H0z" />
      <path fill="#9cba79" d="M0 32h18v3h14v3h14v3h23v3h36v-2h14v-3h19v-3h16v-3h26v47H0z" />
      <g className="tutor-sky" fill="#914660">
        <g transform="translate(24 7)"><Birds /></g>
      </g>
      <path fill="#e2ea91" d="M0 46h25v-3h27v2h16v1h49v-2h13v-2h32v3h18v35H0z" />
      <path fill="#b7d87c" d="M0 54h19v3h20v3h15v3h75v-3h12v-4h15v-4h24v28H0z" />
      <path fill="#8ac373" d="M0 63h18v4h12v4h19v4h84v-3h15v-5h16v-4h16v17H0zM71 48h38v2H71z" />
      <path fill="#579666" d="M28 54h2v5h4v-2h2v4h-6v3h-2zM145 51h2v10h-2v-4h-5v-4h2v2h3zM43 47h2v7h-2z" />
      <path fill="#f17277" d="M25 48h3v2h2v-2h3v6h-2v2h-4v-2h-2zM142 45h3v2h2v-2h3v6h-2v2h-4v-2h-2z" />
      <path fill="#fffbe4" d="M41 44h6v4h-6zM12 48h4v2h-4zM126 48h4v2h-4zM158 60h5v2h-5zM40 66h4v2h-4z" />
    </g>
  );
}

function Forest() {
  return (
    <g className="tutor-forest">
      <path fill="#dcf6da" d="M0-52h180V80H0z" />
      <path className="scenery-sparks" fill="#fff7bb" d="M63 0h20v6h-4v6h-4v6h-4v6h-4v6h-4v6H39v-6h4v-6h4v-6h4v-6h4V6h8zM119 1h9v6h-4v6h-4v6h-4v6h-9v-6h4v-6h4V7h4z" />
      <path fill="#95d6af" d="M0 18h16v-6h12v7h21v-8h9v-5h4v5h5v10h6v7h26v-9h12v-5h6V9h5v5h6v7h13V9h18v5h21v49H0z" />
      <path fill="#58b597" d="M0 14h27v10h11v5h14v-7h5v-4h5v4h4v6h5v7h34v-4h9v-8h5v-6h6v6h5v6h15V13h35v47H0z" />
      <path fill="#348978" d="M0 27h21v6h15v3h15v-3h9v4h9v4h44v-4h12v-4h17V23h38v38H0z" />
      <g id="tutor-pine">
        <path fill="#855449" d="M33 25h7v23h-7z" />
        <path fill="#256b62" d="M34 0h5v6h4v5h4v5h-4v3h5v5h4v4h-6v3h4v4h5v5H18v-5h5v-4h4v-3h-6v-4h4v-5h5v-3h-4v-5h4V6h4z" />
        <path fill="#40a46c" d="M34 0h5v6h-3v6h-4v4h-6v-5h4V6h4zM30 16h10v4h-5v4h-5v4h-9v-4h4v-5h5zM27 28h12v4h-6v4h-6v4h-9v-5h5v-4h4z" />
        <path fill="#93d768" d="M34 0h5v4h-5zM30 16h7v3h-7zM27 28h9v3h-9z" />
      </g>
      <use href="#tutor-pine" x="105" y="2" />
      <use href="#tutor-pine" transform="translate(135 2) scale(1.1)" />
      <use href="#tutor-pine" transform="translate(-23 2) scale(1.1)" />
      <path fill="#6ec077" d="M0 43h15v-3h11v4h19v-3h12v3h59v-3h9v-2h12v5h20v-4h16v3h7v37H0z" />
      <path fill="#bae987" d="M0 51h15v-3h29v3h14v-4h19v-2h26v2h23v3h23v-3h31v33H0z" />
      <path fill="#459969" d="M0 57h15v6h13v4h15v5h92v-4h12v-5h18v-6h15v23H0zM71 48h38v2H71z" />
      <path fill="#fff2c9" d="M30 54h5v8h-5zM41 56h4v5h-4zM140 51h5v7h-5z" />
      <path fill="#ea6556" d="M29 48h7v3h3v5H26v-5h3zM40 53h6v2h2v2H38v-2h2zM139 45h7v3h3v5h-13v-5h3z" />
      <path fill="#fff6b4" d="M30 50h3v3h-3zM143 48h3v3h-3z" />
      <path className="scenery-motes" fill="#fff6b4" d="M48 25h2v2h-2zM58 34h3v3h-3zM114 18h2v2h-2zM132 36h3v3h-3zM156 58h3v3h-3z" />
    </g>
  );
}

function River() {
  return (
    <g className="tutor-river">
      <path fill="#c1f2ff" d="M0-52h180V80H0z" />
      <path fill="#fff" d="M21 9h8V6h5V3h12v3h5v3h8v3H21zM113 7h5V4h8V1h11v3h6v3h14v3h-44z" />
      <path fill="#75c9cf" d="M0 8h13v5h9v3h24v4h12v3h7v4h48v-3h8v-5h20v-4h21V9h18v40H0z" />
      <path fill="#509d99" d="M0 17h16v4h13v3h25v4h8v4h47v-3h17v-8h28v-3h26v25H0z" />
      <path fill="#376f79" d="M0 22h24v6h17v5h12v4h67v-4h6V23h54v32H0z" />
      <path fill="#75d689" d="M0 19h25v5h17v5h12v5H41v-5H24v-4H0zM121 24v-4h5v-3h24v-4h30v9h-32v2z" />
      <path fill="#41bfd3" d="M0 38h38v-3h102v-4h40v49H0z" />
      <path fill="#45a7c8" d="M0 52h14v4h25v4h38v3h38v-4h23v-4h26v-7h16v32H0z" />
      <path className="scenery-current" fill="#82ebed" d="M16 41h43v2H16zM39 37h32v2H39zM111 45h50v2h-50zM15 62h27v2H15zM135 57h22v2h-22z" />
      <path fill="#82ebed" d="M129 22h17v9h3v7h-22v-9h2z" />
      <path className="river-fall" fill="#e9ffff" d="M136 23h2v3h-2zM146 28h2v4h-2z" />
      <path fill="#e9ffff" d="M130 22h5v4h-2v12h-4V27h1zM140 22h4v8h2v5h-3v-4h-3zM121 36h5v-2h5v2h6v-3h5v3h6v-2h5v3h4v3h-36z" />
      <path fill="#2d869e" d="M51 49h6v-3h65v3h6v5H51zM22 56h19v5H22zM43 50h11v4H43zM133 51h16v5h-16zM147 65h23v6h-23z" />
      <path fill="#a57654" d="M56 46h66v6H56z" />
      <path fill="#afe075" d="M55 45h7v-2h10v-1h37v1h8v2h7v4H55z" />
      <path fill="#74b765" d="M71 47h38v2H71zM55 48h9v2h-9zM116 47h8v3h-8z" />
      <path fill="#8792a1" d="M23 52h17v6H23zM43 47h11v4H43zM134 48h14v6h-14zM148 61h21v6h-21z" />
      <path fill="#e4d9bb" d="M26 50h11v2h3v3H23v-3h3zM45 46h7v1h2v2H43v-2h2zM137 46h8v2h3v3h-14v-3h3zM152 59h13v2h4v3h-21v-3h4z" />
      <path className="scenery-sparks" fill="#fff" d="M29 34h2v2h-2zM31 45h11v2H31zM18 66h10v2H18zM138 60h5v2h-5zM159 44h7v2h-7zM151 28h2v2h-2z" />
    </g>
  );
}

function Night() {
  return (
    <g className="tutor-night">
      <path fill="#303767" d="M0-52h180V80H0z" />
      <path fill="#514783" d="M0 9h180v52H0z" />
      <path fill="#7161a5" d="M0 23h180v25H0z" />
      <path fill="#a584bf" d="M0 32h180v15H0z" />
      <g className="tutor-moon" transform="translate(0 2)">
        <path fill="#fff0ad" d="M132 1h6v3h-4v4h-2v7h3v3h4v1h6v-3h3v5h-3v3h-4v2h-10v-2h-4v-4h-3V8h3V4h5z" />
        <path fill="#fffde1" d="M132 1h6v3h-6v3h-3v6h-2V8h1V5h4z" />
      </g>
      <path className="scenery-sparks" fill="#ffedac" d="M37 5h2v4h4v2h-4v4h-2v-4h-4V9h4zM59 20h2v3h3v2h-3v3h-2v-3h-3v-2h3zM111 9h2v3h3v2h-3v3h-2v-3h-3v-2h3zM155 2h2v3h3v2h-3v3h-2V7h-3V5h3z" />
      <path fill="#e1e5ff" d="M14 18h2v2h-2zM25 1h2v2h-2zM46 22h2v2h-2zM55 5h2v2h-2zM66 14h2v2h-2zM84 2h2v2h-2zM99 22h2v2h-2zM117 1h2v2h-2zM140 8h2v2h-2zM150 25h2v2h-2zM168 16h2v2h-2z" />
      <path fill="#514880" d="M0 26h22v5h12v4h12v3h19v3h40v-4h21v-3h12v-4h19v-5h23v42H0z" />
      <path fill="#30355f" d="M0 23h13v5h9v5h8v6h11v-4h4v-5h3v5h4v6h12v4h49v-3h12v-4h11v-5h12v-3h16v-8h16v46H0z" />
      <path fill="#726ead" d="M0 46h35v-3h17v3h72v-2h20v-3h36v39H0z" />
      <path fill="#aca0da" d="M9 47h24v2H9zM71 48h38v2H71zM119 48h32v2h-32zM130 52h12v2h-12zM136 56h10v2h-10z" />
      <path fill="#344d70" d="M0 48h14v4h14v4h18v5h12v5h59v-3h17v-3h15v-4h11v-5h20v29H0z" />
      <path fill="#182f4e" d="M0 59h21v4h10v4h16v6h85v-4h13v-4h18v-5h17v20H0z" />
      <g className="scenery-motes" fill="#fff08a">
        <path d="M20 43h2v2h-2zM41 49h2v2h-2zM143 63h3v3h-3zM155 50h2v2h-2z" />
        <path className="scenery-sparks" d="M30 56h3v3h-3zM37 70h2v2h-2zM127 41h2v2h-2z" />
      </g>
    </g>
  );
}
