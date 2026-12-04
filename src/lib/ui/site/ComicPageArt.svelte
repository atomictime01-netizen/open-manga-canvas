<script lang="ts">
	/**
	 * The landing-page illustration: a five-panel comic page as it looks in the editor, with a
	 * speech bubble selected and its tail handle under the cursor. Drawn by hand as SVG.
	 */
	import { bubblePath, bubbleTip, burstPoints, speedLines, type BubbleSpec } from './shapes';

	interface Props {
		class?: string;
	}

	let { class: className = '' }: Props = $props();

	const uid = $props.id();

	const INK = '#0b0f12';
	const PAPER = '#edf3f5';
	const RED = '#0f766e';

	const P2 = '104,206 296,206 266,406 104,406';
	const P3 = '308,206 480,206 480,406 278,406';

	const speech: BubbleSpec = { cx: 232, cy: 246, rx: 50, ry: 28, tailAngle: 2.25, tailGap: 0.22, tailLength: 20 };
	const speechPath = bubblePath(speech);
	const tip = bubbleTip(speech);

	const vertical: BubbleSpec = { cx: 417, cy: 492, rx: 30, ry: 62, tailAngle: 2, tailGap: 0.2, tailLength: 22 };
	const verticalPath = bubblePath(vertical);
	const verticalText = ['間', 'に', '合', 'う', '！'];

	const lines = speedLines(392, 306, 58, 270, 34);
	const burst = burstPoints(390, 304, 62, 44, 11, 0.7);

	const skyline =
		'104,196 104,150 130,150 130,128 158,128 158,160 184,160 184,112 214,112 214,146 240,146 240,134 262,134 262,166 292,166 292,120 322,120 322,152 350,152 350,100 384,100 384,140 412,140 412,124 440,124 440,158 462,158 462,136 480,136 480,196';
	const windows: [number, number][] = [
		[138, 138], [192, 122], [202, 122], [192, 136], [300, 130], [310, 144],
		[358, 110], [368, 110], [358, 124], [446, 134], [420, 150], [246, 146]
	];
	const fringe =
		'104,416 344,416 344,446 322,470 300,440 272,476 246,442 216,474 190,440 160,470 136,442 104,462';
	const eyes = [
		{ cx: 174, brow: 'M142 476 L204 488' },
		{ cx: 274, brow: 'M306 476 L244 488' }
	];
	const handles: [number, number][] = [
		[180, 216], [284, 216], [180, 276], [284, 276]
	];
</script>

<svg
	viewBox="0 0 524 640"
	class={className}
	role="img"
	aria-label="A five-panel comic page in the OpenMangaCanvas editor. A speech bubble is selected and the cursor is dragging its tail."
>
	<defs>
		<pattern id="{uid}-light" width="7" height="7" patternUnits="userSpaceOnUse">
			<circle cx="3.5" cy="3.5" r="1.2" fill={PAPER} />
		</pattern>
		<pattern id="{uid}-dark" width="6" height="6" patternUnits="userSpaceOnUse">
			<circle cx="3" cy="3" r="1.1" fill={INK} />
		</pattern>
		<clipPath id="{uid}-p1"><rect x="104" y="46" width="376" height="150" /></clipPath>
		<clipPath id="{uid}-p2"><polygon points={P2} /></clipPath>
		<clipPath id="{uid}-p3"><polygon points={P3} /></clipPath>
		<clipPath id="{uid}-p4"><rect x="104" y="416" width="240" height="178" /></clipPath>
		<clipPath id="{uid}-p5"><rect x="354" y="416" width="126" height="178" /></clipPath>
	</defs>

	<!-- Tool strip -->
	<g>
		<rect x="6" y="160" width="46" height="236" rx="14" fill="#11171b" stroke="#332d2d" stroke-width="1.5" />
		<path d="M23 180 L23 199 L28 195 L31.5 202 L34.5 200.5 L31 194 L37 194 Z" fill="#93a4ad" />
		<rect x="13" y="216" width="32" height="32" rx="9" fill={RED} />
		<g fill="none" stroke="#fff" stroke-width="2">
			<rect x="21" y="224" width="16" height="16" />
			<path d="M21 231 H37 M30 231 V240" />
		</g>
		<g fill="none" stroke="#93a4ad" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
			<path d="M29 266 c7 0 10 4 10 8 s-4 8 -10 8 c-1.500 0 -3 -0.300 -4 -0.800 l-5 3.300 l1.800 -5.500 c-1.800 -1.500 -2.800 -3.200 -2.800 -5 c0 -4 3 -8 10 -8 z" />
			<path d="M21 311 H37 M29 311 V329" />
			<path d="M37 348 L26 364 M24 366 a3 3 0 1 0 0.100 0" />
		</g>
	</g>

	<!-- Page with a red offset block behind it -->
	<rect x="92" y="34" width="424" height="596" fill={RED} />
	<rect x="80" y="22" width="424" height="596" fill={PAPER} stroke={INK} stroke-width="2" />

	<!-- Panel 1: the city at midnight -->
	<g clip-path="url(#{uid}-p1)">
		<rect x="104" y="46" width="376" height="150" fill="#222c33" />
		<rect x="104" y="46" width="376" height="96" fill="url(#{uid}-light)" opacity="0.3" />
		<circle cx="404" cy="104" r="40" fill={RED} />
		<polygon points={skyline} fill={INK} />
		{#each windows as [x, y], i (i)}
			<rect {x} {y} width="5" height="7" fill={PAPER} />
		{/each}
		<rect x="114" y="56" width="170" height="24" fill={PAPER} stroke={INK} stroke-width="2" />
		<text
			x="123"
			y="72.500"
			font-family="'Comic Neue', sans-serif"
			font-size="10.5"
			font-weight="700"
			fill={INK}
			textLength="152"
			lengthAdjust="spacingAndGlyphs">MIDNIGHT. PAGES DUE AT NINE.</text
		>
	</g>

	<!-- Panel 2: the question -->
	<g clip-path="url(#{uid}-p2)">
		<polygon points={P2} fill={PAPER} />
		<rect x="104" y="338" width="200" height="68" fill="url(#{uid}-dark)" opacity="0.22" />
		<path d="M108 406 Q116 362 160 352 Q206 362 214 406 Z" fill={INK} />
		<rect x="151" y="334" width="18" height="22" fill={PAPER} stroke={INK} stroke-width="3" />
		<ellipse cx="160" cy="310" rx="27" ry="31" fill={PAPER} stroke={INK} stroke-width="3" />
		<path
			d="M131 312 Q126 268 162 266 Q196 266 190 314 Q184 296 172 288 Q164 300 150 296 Q140 300 131 312 Z"
			fill={INK}
		/>
		<ellipse cx="150" cy="315" rx="3" ry="5" fill={INK} />
		<ellipse cx="171" cy="315" rx="3" ry="5" fill={INK} />
		<path d="M155 329 Q160 332 166 329" fill="none" stroke={INK} stroke-width="2" stroke-linecap="round" />
		<path d={speechPath} fill="#fff" stroke={INK} stroke-width="3" stroke-linejoin="round" />
		<g font-family="'Comic Neue', sans-serif" font-size="11" font-weight="700" fill={INK} text-anchor="middle">
			<text x="232" y="243" textLength="64" lengthAdjust="spacingAndGlyphs">You're still</text>
			<text x="232" y="256" textLength="46" lengthAdjust="spacingAndGlyphs">drawing?</text>
		</g>
	</g>

	<!-- Panel 3: the shock -->
	<g clip-path="url(#{uid}-p3)">
		<polygon points={P3} fill={RED} />
		{#each lines as points, i (i)}
			<polygon {points} fill={INK} />
		{/each}
		<polygon points={burst} fill={PAPER} stroke={INK} stroke-width="3" stroke-linejoin="miter" />
		<text
			x="390"
			y="316"
			font-family="'Bangers', 'Comic Neue', sans-serif"
			font-size="30"
			fill={INK}
			text-anchor="middle"
			textLength="76"
			lengthAdjust="spacingAndGlyphs">NINE?!</text
		>
	</g>

	<!-- Panel 4: the resolve -->
	<g clip-path="url(#{uid}-p4)">
		<rect x="104" y="416" width="240" height="178" fill={PAPER} />
		<polygon points={fringe} fill={INK} />
		{#each eyes as eye (eye.cx)}
			<path d={eye.brow} fill="none" stroke={INK} stroke-width="6" stroke-linecap="round" />
			<ellipse cx={eye.cx} cy="516" rx="14" ry="17" fill={RED} stroke={INK} stroke-width="3" />
			<ellipse cx={eye.cx} cy="517" rx="5.5" ry="8" fill={INK} />
			<circle cx={eye.cx - 5} cy="509" r="4" fill="#fff" />
			<path
				d="M{eye.cx - 30} 510 Q{eye.cx} 486 {eye.cx + 30} 510"
				fill="none"
				stroke={INK}
				stroke-width="6"
				stroke-linecap="round"
			/>
			<path
				d="M{eye.cx - 16} 537 Q{eye.cx} 542 {eye.cx + 16} 537"
				fill="none"
				stroke={INK}
				stroke-width="2"
				stroke-linecap="round"
			/>
			<rect x={eye.cx - 28} y="548" width="56" height="16" fill="url(#{uid}-dark)" opacity="0.45" />
		{/each}
		<path d="M222 546 l5 9 h-7" fill="none" stroke={INK} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
		<path d="M208 577 Q224 582 241 575" fill="none" stroke={INK} stroke-width="3" stroke-linecap="round" />
	</g>

	<!-- Panel 5: vertical lettering -->
	<g clip-path="url(#{uid}-p5)">
		<rect x="354" y="416" width="126" height="178" fill="#11171b" />
		<rect x="354" y="416" width="126" height="178" fill="url(#{uid}-light)" opacity="0.22" />
		<path d={verticalPath} fill="#fff" stroke={INK} stroke-width="3" stroke-linejoin="round" />
		<g font-family="'Noto Sans JP', sans-serif" font-size="17" font-weight="700" fill={INK} text-anchor="middle" lang="ja">
			{#each verticalText as char, i (i)}
				<text x="417" y={456 + i * 19}>{char}</text>
			{/each}
		</g>
	</g>

	<!-- Panel borders, drawn last so they stay crisp -->
	<g fill="none" stroke={INK} stroke-width="4" stroke-linejoin="miter">
		<rect x="104" y="46" width="376" height="150" />
		<polygon points={P2} />
		<polygon points={P3} />
		<rect x="104" y="416" width="240" height="178" />
		<rect x="354" y="416" width="126" height="178" />
	</g>

	<!-- Editor overlay: the selected bubble, its tail handle and the cursor -->
	<g>
		<rect x="180" y="216" width="104" height="60" fill="none" stroke="#14b8a6" stroke-width="1.5" stroke-dasharray="5 3" />
		{#each handles as [x, y], i (i)}
			<rect x={x - 3.5} y={y - 3.5} width="7" height="7" fill="#fff" stroke="#14b8a6" stroke-width="1.5" />
		{/each}
		<circle cx={tip.x} cy={tip.y} r="5.5" fill="#14b8a6" stroke="#fff" stroke-width="2" />
		<path
			transform="translate({tip.x + 4} {tip.y + 5})"
			d="M0 0 L0 19 L5 15 L8.500 22 L11.500 20.500 L8 14 L14 14 Z"
			fill="#fff"
			stroke={INK}
			stroke-width="1.5"
			stroke-linejoin="round"
		/>
	</g>
</svg>
