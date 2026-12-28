const fs = require('fs');
const path = require('path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const {
  FaAppleWhole,
  FaBell,
  FaDownload,
  FaStar,
  FaArrowLeft,
  FaArrowRight,
  FaArrowsRotate,
  FaBed,
  FaBowlFood,
  FaBottleWater,
  FaBreadSlice,
  FaCalendarDays,
  FaCamera,
  FaCarrot,
  FaChartColumn,
  FaCheck,
  FaCircleExclamation,
  FaComments,
  FaLock,
  FaPaperPlane,
  FaClipboardList,
  FaDumbbell,
  FaFilePen,
  FaFloppyDisk,
  FaFire,
  FaHandsClapping,
  FaHouse,
  FaImage,
  FaLeaf,
  FaList,
  FaMagnifyingGlass,
  FaPalette,
  FaPause,
  FaPenToSquare,
  FaPersonRunning,
  FaPlay,
  FaPlus,
  FaQrcode,
  FaRightFromBracket,
  FaRulerCombined,
  FaSeedling,
  FaSignal,
  FaSliders,
  FaStopwatch,
  FaTrashCan,
  FaTriangleExclamation,
  FaUser,
  FaWeightScale,
  FaWheatAwn,
  FaXmark,
  FaClipboard,
} = require('react-icons/fa6');
const { CgGym } = require('react-icons/cg');

const ICONS = {
  apple: FaAppleWhole,
  arrowLeft: FaArrowLeft,
  arrowRight: FaArrowRight,
  arrowsRotate: FaArrowsRotate,
  bed: FaBed,
  bell: FaBell,
  bowlFood: FaBowlFood,
  bottleWater: FaBottleWater,
  bread: FaBreadSlice,
  calendar: FaCalendarDays,
  camera: FaCamera,
  carrot: FaCarrot,
  chart: FaChartColumn,
  chat: FaComments,
  check: FaCheck,
  close: FaXmark,
  clipboard: FaClipboardList,
  clapping: FaHandsClapping,
  download: FaDownload,
  dumbbell: FaDumbbell,
  edit: FaPenToSquare,
  error: FaCircleExclamation,
  filePen: FaFilePen,
  fire: FaFire,
  save: FaFloppyDisk,
  house: FaHouse,
  image: FaImage,
  leaf: FaLeaf,
  list: FaList,
  lock: FaLock,
  magnify: FaMagnifyingGlass,
  palette: FaPalette,
  pause: FaPause,
  play: FaPlay,
  plus: FaPlus,
  qrcode: FaQrcode,
  logout: FaRightFromBracket,
  ruler: FaRulerCombined,
  send: FaPaperPlane,
  seedling: FaSeedling,
  signal: FaSignal,
  sliders: FaSliders,
  star: FaStar,
  running: FaPersonRunning,
  stopwatch: FaStopwatch,
  trash: FaTrashCan,
  warning: FaTriangleExclamation,
  user: FaUser,
  weightScale: FaWeightScale,
  wheat: FaWheatAwn,
  gym: CgGym,
};

function toSvg(Component) {
  return renderToStaticMarkup(
    React.createElement(Component, {
      className: 'agoge-icon',
      'aria-hidden': 'true',
      focusable: 'false'
    })
  );
}

const serializedIcons = Object.fromEntries(
  Object.entries(ICONS).map(([name, Component]) => [name, toSvg(Component)])
);

const output = `/* eslint-disable */
/* Généré par scripts/generate-icons.js */
(function () {
  window.AgogeIcons = Object.freeze(${JSON.stringify(serializedIcons, null, 2)});

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-icon]').forEach((node) => {
      node.innerHTML = window.AgogeIcons[node.dataset.icon] || '';
    });
  });
})();
`;

const target = path.join(__dirname, '..', 'public', 'js', 'icons.js');
fs.writeFileSync(target, output, 'utf8');
console.log(`Generated ${target}`);
