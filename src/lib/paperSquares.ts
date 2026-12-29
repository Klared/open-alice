import { hierarchy, treemap, treemapSquarify } from "d3-hierarchy";
import type { FieldPaper, PersonPaper } from "./personPapers";
import { cellPath, mixHex } from "./taxonomy";
import { DOMAIN_COLORS } from "./ternary";
import type { MosaicIsland } from "./mosaic";

/** A paper as a cell of its author's block. */
export interface SquarePaper {
  wid: number;
  citations: number;
  /** One colour, or one per subfield for a paper in several: the cell is then split evenly between them. */
  fills: string[];
}

export interface PaperSquare {
  id: number;
  d: string;
  /** What fills it, side by side. */
  parts: { d: string; fill: string }[];
}

const NO_COLOUR = "#d9d9d6";
const squareFill = (colour: string) => mixHex(colour, "#ffffff", 0.4);

/** A paper's main domain, or none when no domain clearly leads. */
function leadingDomain(p: PersonPaper): "computing" | "communication" | "sensing" | null {
  const shares = [
    ["computing", p.computing],
    ["communication", p.communication],
    ["sensing", p.sensing],
  ] as const;
  const [key, share] = shares.reduce((best, next) => (next[1] > best[1] ? next : best));
  return share >= 0.4 ? key : null;
}

export const quantumSquares = (papers: PersonPaper[]): SquarePaper[] =>
  papers.map((paper) => {
    const domain = leadingDomain(paper);
    return { wid: paper.wid, citations: paper.citations, fills: [domain ? squareFill(DOMAIN_COLORS[domain]) : NO_COLOUR] };
  });

/** `colours` in the order of the field's subfields. A paper in none is grey. */
export const fieldSquares = (papers: FieldPaper[], colours: string[]): SquarePaper[] =>
  papers.map(({ wid, citations, subfields }) => ({
    wid,
    citations,
    fills: subfields.length ? subfields.map((i) => squareFill(colours[i])) : [NO_COLOUR],
  }));

/**
 * One cell per paper, filling the researcher's block. A cell's area follows the
 * paper's citations (square-rooted, so one famous paper does not swallow the
 * block, and an uncited paper still gets a visible cell). The cells are laid
 * out by arc length and depth, so they come out roughly square.
 */
export function paperSquares(papers: SquarePaper[], cell: MosaicIsland["cell"]): PaperSquare[] {
  if (!papers.length) return [];
  const width = (cell.a1 - cell.a0) * ((cell.r0 + cell.r1) / 2);
  const height = cell.r1 - cell.r0;
  if (width <= 0 || height <= 0) return [];

  const root = hierarchy<{ paper?: SquarePaper; children?: { paper: SquarePaper }[] }>({
    children: papers.map((paper) => ({ paper })),
  }).sum((d) => (d.paper ? Math.sqrt(1 + d.paper.citations) : 0));
  const laidOut = treemap<(typeof root)["data"]>().size([width, height]).tile(treemapSquarify.ratio(1))(root);

  const out: PaperSquare[] = [];
  for (const leaf of laidOut.leaves()) {
    const paper = leaf.data.paper!;
    const a0 = cell.a0 + (leaf.x0 / width) * (cell.a1 - cell.a0);
    const a1 = cell.a0 + (leaf.x1 / width) * (cell.a1 - cell.a0);
    const [r0, r1] = [cell.r0 + leaf.y0, cell.r0 + leaf.y1];
    const d = cellPath(a0, a1, r0, r1);
    if (!d) continue;
    const step = (a1 - a0) / paper.fills.length;
    const parts = paper.fills.map((fill, i) => ({
      fill,
      d: paper.fills.length === 1 ? d : (cellPath(a0 + i * step, a0 + (i + 1) * step, r0, r1) ?? ""),
    }));
    out.push({ id: paper.wid, d, parts });
  }
  return out;
}
