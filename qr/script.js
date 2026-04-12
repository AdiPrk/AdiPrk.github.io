const fun = "https://www.youtube.com/watch?v=QDia3e12czc";

const qrCode = new QRCodeStyling({
    width: 200,
    height: 200,
    type: "canvas",
    data: fun, 
    dotsOptions: { color: "#000000", type: "square" },
    cornersSquareOptions: { color: "#000000", type: "square" },
    backgroundOptions: { color: "#ffffff" }
});

qrCode.append(document.getElementById("qrcode"));

const urlInput = document.getElementById("urlInput");
const qrColor = document.getElementById("qrColor");
const bgColor = document.getElementById("bgColor");
const qrStyle = document.getElementById("qrStyle");
const qrCorners = document.getElementById("qrCorners");
const qrcodeContainer = document.getElementById("qrcode");
const toast = document.getElementById("toastMessage");

function updateQR() {
    const text = urlInput.value.trim();
    
    if (!text) {
        qrcodeContainer.classList.remove("active");
    } else {
        qrcodeContainer.classList.add("active");
    }

    // Tell the library to update the canvas
    qrCode.update({
        data: text || fun, 
        dotsOptions: {
            color: qrColor.value,
            type: qrStyle.value
        },
        cornersSquareOptions: {
            color: qrColor.value,
            type: qrCorners.value
        },
        backgroundOptions: {
            color: bgColor.value
        }
    });
}

urlInput.addEventListener("input", updateQR);
qrColor.addEventListener("input", updateQR);
bgColor.addEventListener("input", updateQR);
qrStyle.addEventListener("change", updateQR);
qrCorners.addEventListener("change", updateQR);

async function copyQR() {
    const canvas = document.querySelector('#qrcode canvas');
    if (!canvas) return;

    try {
        canvas.toBlob(async function(blob) {
            const item = new ClipboardItem({ "image/png": blob });
            await navigator.clipboard.write([item]);
            showToast("✓ Copied to clipboard!", "#4caf50");
        });
    } catch (err) {
        showToast("Failed to copy on this browser.", "#ff5252");
    }
}

function downloadQR() {
    qrCode.download({ name: "qr-code", extension: "png" });
}

function showToast(msg, color) {
    toast.innerText = msg;
    toast.style.color = color;
    setTimeout(() => toast.innerText = "", 3000); 
}

const canvas = document.getElementById('bgCanvas');
const ctx = canvas.getContext('2d');

let particlesArray = [];
const numberOfParticles = 40;

function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

class Particle {
    constructor() {
        this.x = Math.random() * canvas.width;
        this.y = Math.random() * canvas.height;
        this.size = Math.random() * 4 + 1; 
        this.speedX = (Math.random() - 0.5) * 0.3; 
        this.speedY = (Math.random() - 0.5) * 0.3; 
    }

    update() {
        this.x += this.speedX;
        this.y += this.speedY;

        // Wrap around the screen edges
        if (this.x > canvas.width) this.x = 0;
        else if (this.x < 0) this.x = canvas.width;

        if (this.y > canvas.height) this.y = 0;
        else if (this.y < 0) this.y = canvas.height;
    }

    draw() {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.04)'; 
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
        ctx.closePath();
        ctx.fill();
    }
}

function initParticles() {
    particlesArray = [];
    for (let i = 0; i < numberOfParticles; i++) {
        particlesArray.push(new Particle());
    }
}

function animateParticles() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < particlesArray.length; i++) {
        particlesArray[i].update();
        particlesArray[i].draw();
    }
    requestAnimationFrame(animateParticles);
}

initParticles();
animateParticles();