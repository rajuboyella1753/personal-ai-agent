// Manoj presses Alt+Shift+key; this script moves a highlight box over video cards.
let selected = null;

const box = document.createElement("div");
box.style.cssText = "position:fixed;border:4px solid #22d3ee;border-radius:12px;box-shadow:0 0 16px #22d3ee;pointer-events:none;z-index:99999;display:none";
document.documentElement.appendChild(box);

// Video thumbnails that are on the page and have a size
function cards() {
  return [...document.querySelectorAll('a[href^="/watch"], a[href^="/shorts/"]')].filter((link) => {
    const r = link.getBoundingClientRect();
    return r.width > 90 && r.height > 50 && link.querySelector("img, yt-image, yt-thumbnail-view-model");
  });
}

const center = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

function draw() {
  if (!selected || !selected.isConnected) {
    selected = null;
    box.style.display = "none";
    return;
  }
  const r = selected.getBoundingClientRect();
  Object.assign(box.style, { display: "block", left: r.left - 4 + "px", top: r.top - 4 + "px", width: r.width + "px", height: r.height + "px" });
}
addEventListener("scroll", draw, true);
addEventListener("resize", draw);
addEventListener("yt-navigate-finish", () => { selected = null; draw(); });

function select(card) {
  selected = card;
  card.scrollIntoView({ block: "center" });
  draw();
}

function move(dx, dy) {
  const list = cards();
  if (!selected || !list.includes(selected)) {
    const first = list.find((c) => center(c).y > 60 && center(c).y < innerHeight) || list[0];
    if (first) select(first);
    return;
  }
  const from = center(selected);
  let best = null;
  let bestScore = Infinity;
  for (const card of list) {
    const to = center(card);
    const along = (to.x - from.x) * dx + (to.y - from.y) * dy;
    const across = Math.abs((to.x - from.x) * dy) + Math.abs((to.y - from.y) * dx);
    if (along < 20 || (dx && across > 60)) continue;
    const score = along + across * 3;
    if (score < bestScore) [best, bestScore] = [card, score];
  }
  if (best) select(best);
  else if (dy) scrollBy(0, dy * innerHeight * 0.7);
}

const actions = {
  37: () => move(-1, 0),            // left
  39: () => move(1, 0),             // right
  38: () => move(0, -1),            // up
  40: () => move(0, 1),             // down
  80: () => {                       // "play it"
    if (selected) selected.click();
    else document.querySelector("video")?.play();
  },
  83: () => document.querySelector("video")?.pause(),   // "stop it"
};

addEventListener("keydown", (e) => {
  const action = e.altKey && e.shiftKey && actions[e.keyCode];
  if (!action) return;
  e.preventDefault();
  e.stopPropagation();
  action();
}, true);