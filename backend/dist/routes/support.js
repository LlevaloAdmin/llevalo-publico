"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const rateLimits_1 = require("../middleware/rateLimits");
const email_1 = require("../utils/email");
const router = (0, express_1.Router)();
const textoValido = (value, minLength, maxLength) => typeof value === 'string'
    && value.trim().length >= minLength
    && value.trim().length <= maxLength;
router.post('/', rateLimits_1.soporteRateLimit, async (req, res) => {
    const nombre = req.body?.nombre;
    const email = req.body?.email;
    const mensaje = req.body?.mensaje;
    if ((nombre !== undefined && !textoValido(nombre, 0, 100))
        || (email !== undefined
            && (typeof email !== 'string'
                || email.length > 254
                || (email.trim() !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))))
        || !textoValido(mensaje, 10, 2000)) {
        res.status(400).json({ error: 'Revisa el mensaje y los datos de contacto.' });
        return;
    }
    try {
        await (0, email_1.enviarMensajeAtencion)(typeof nombre === 'string' ? nombre.trim() : '', typeof email === 'string' ? email.trim() : '', mensaje.trim());
        res.json({ mensaje: 'Tu mensaje fue enviado a atención al cliente.' });
    }
    catch (error) {
        console.error('No se pudo enviar un mensaje a atención al cliente:', error);
        res.status(502).json({ error: 'No se pudo enviar el mensaje. Inténtalo más tarde.' });
    }
});
exports.default = router;
