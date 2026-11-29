import { Router, type Request, type Response } from 'express';
import { soporteRateLimit } from '../middleware/rateLimits';
import { enviarMensajeAtencion } from '../utils/email';

const router = Router();

const textoValido = (value: unknown, minLength: number, maxLength: number): value is string =>
  typeof value === 'string'
  && value.trim().length >= minLength
  && value.trim().length <= maxLength;

router.post('/', soporteRateLimit, async (req: Request, res: Response): Promise<void> => {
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
    await enviarMensajeAtencion(
      typeof nombre === 'string' ? nombre.trim() : '',
      typeof email === 'string' ? email.trim() : '',
      mensaje.trim()
    );
    res.json({ mensaje: 'Tu mensaje fue enviado a atención al cliente.' });
  } catch (error) {
    console.error('No se pudo enviar un mensaje a atención al cliente:', error);
    res.status(502).json({ error: 'No se pudo enviar el mensaje. Inténtalo más tarde.' });
  }
});

export default router;
