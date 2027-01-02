// Motion for the marketing page. The page stays readable without it.
import qrcode from './qrcode.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const STEP_MS = 5000;

// A real, scannable table QR that opens the menu with Table 04 selected.
const qr = qrcode(0, 'M');
qr.addData(new URL('users.html?t=4', location.href).href);
qr.make();
$('#tent-qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });

const observer = new IntersectionObserver((entries) => {
  for (const entry of entries.filter((e) => e.isIntersecting)) {
    entry.target.classList.add('is-visible');
    observer.unobserve(entry.target);
  }
}, { rootMargin: '0px 0px -8% 0px' });
$$('.reveal').forEach((node) => observer.observe(node));

// ---------- Hero phone ----------

const heroShots = $$('.hero-phone img');
let heroIndex = 0;
function nextHeroShot() {
  heroShots[heroIndex].classList.remove('is-active');
  heroIndex = (heroIndex + 1) % heroShots.length;
  heroShots[heroIndex].classList.add('is-active');
}

// ---------- Order journey ----------

const journey = $('#journey');
const steps = $$('.journey-steps button');
const scenes = $$('.journey-stage .scene');
const salesFigure = $('#sales-figure');
let step = 0;
let stepTimer;
let journeyVisible = false;
let paused = false;

const rupees = (value) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function countSales() {
  const from = Number(salesFigure.dataset.from);
  const to = Number(salesFigure.dataset.to);
  if (reducedMotion || paused) {
    salesFigure.textContent = rupees(to);
    return;
  }
  const start = performance.now();
  const tick = (now) => {
    const progress = Math.min(1, Math.max(0, (now - start - 900) / 1200));
    salesFigure.textContent = rupees(from + (to - from) * progress);
    if (progress < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function showStep(index) {
  step = index;
  steps.forEach((button, i) => (i === index ? button.setAttribute('aria-current', 'step') : button.removeAttribute('aria-current')));
  scenes.forEach((scene, i) => scene.classList.toggle('is-active', i === index));
  if (scenes[index].classList.contains('scene-bill')) countSales();
  schedule();
}

function schedule() {
  clearTimeout(stepTimer);
  const playing = journeyVisible && !paused && !reducedMotion;
  // Removing and re-adding the class restarts the progress bar.
  journey.classList.remove('is-playing');
  if (!playing) return;
  void journey.offsetWidth;
  journey.classList.add('is-playing');
  stepTimer = setTimeout(() => showStep((step + 1) % steps.length), STEP_MS);
}

journey.style.setProperty('--step-time', `${STEP_MS}ms`);
steps.forEach((button, i) => button.addEventListener('click', () => showStep(i)));

// Start from the first step when the section comes into view.
new IntersectionObserver(([entry]) => {
  journeyVisible = entry.isIntersecting;
  if (journeyVisible) showStep(0);
  else schedule();
}, { threshold: 0.25 }).observe(journey);

if (!reducedMotion) {
  setInterval(() => { if (!paused && !document.hidden) nextHeroShot(); }, 3200);
}

$('#motion-toggle').addEventListener('click', (event) => {
  paused = !paused;
  document.documentElement.classList.toggle('paused', paused);
  event.currentTarget.setAttribute('aria-pressed', String(paused));
  event.currentTarget.textContent = paused ? '▶ Play animations' : '❚❚ Pause animations';
  schedule();
});

// ---------- Screenshot tabs ----------

const tabs = $$('[role="tab"]');
function selectTab(tab) {
  for (const other of tabs) {
    const selected = other === tab;
    other.setAttribute('aria-selected', String(selected));
    other.tabIndex = selected ? 0 : -1;
    document.getElementById(other.getAttribute('aria-controls')).hidden = !selected;
  }
}
tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => selectTab(tab));
  tab.addEventListener('keydown', (event) => {
    const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const next = tabs[(i + move + tabs.length) % tabs.length];
    selectTab(next);
    next.focus();
  });
});
