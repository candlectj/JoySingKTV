use std::path::{Path, PathBuf};

use image::{ImageBuffer, Rgba};
use qrcode::{Color, QrCode};

const SPLASH_WIDTH: u32 = 1920;
const SPLASH_HEIGHT: u32 = 1080;

/// Generates a 1920x1080 branded KTV idle splash PNG with a crisp scannable QR code
/// positioned on the left half (`x = 200..660, y = 310..770`), leaving the right half
/// clean for localized libass vector typography.
pub fn generate_idle_splash_png(url: &str, output_path: &Path) -> Result<PathBuf, String> {
    if let Some(parent) = output_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create splash dir: {e}"))?;
    }

    let qr = QrCode::new(url.as_bytes()).map_err(|e| format!("encode QR: {e}"))?;
    let modules = qr.width() as u32;

    let mut img: ImageBuffer<Rgba<u8>, Vec<u8>> = ImageBuffer::new(SPLASH_WIDTH, SPLASH_HEIGHT);

    // Rich dark KTV stage gradient background (deep slate-indigo to midnight)
    for (x, y, pixel) in img.enumerate_pixels_mut() {
        let fx = x as f32 / SPLASH_WIDTH as f32;
        let fy = y as f32 / SPLASH_HEIGHT as f32;
        // Subtle radial glow behind the QR card & title area
        let dx = fx - 0.35;
        let dy = fy - 0.5;
        let dist = (dx * dx + dy * dy).sqrt();
        let glow = (1.0 - (dist * 1.45).min(1.0)).powf(2.0);

        let r = (10.0 + glow * 32.0 + (1.0 - fy) * 8.0).clamp(0.0, 255.0) as u8;
        let g = (14.0 + glow * 26.0 + (1.0 - fx) * 6.0).clamp(0.0, 255.0) as u8;
        let b = (28.0 + glow * 64.0 + (1.0 - fy) * 14.0).clamp(0.0, 255.0) as u8;
        *pixel = Rgba([r, g, b, 255]);
    }

    // Draw subtle top/bottom stage accent hairlines
    let accent = Rgba([99, 102, 241, 255]);
    for x in 0..SPLASH_WIDTH {
        for y in 0..4 {
            img.put_pixel(x, y, accent);
        }
    }

    // White QR card container: x = 200..660, y = 310..770 (460x460)
    let card_x = 200u32;
    let card_y = 310u32;
    let card_size = 460u32;
    let border_pad = 10u32;

    // Subtle indigo outer frame around card
    let frame_color = Rgba([79, 70, 229, 255]);
    for y in (card_y - border_pad)..(card_y + card_size + border_pad) {
        for x in (card_x - border_pad)..(card_x + card_size + border_pad) {
            img.put_pixel(x, y, frame_color);
        }
    }

    // Pure white quiet-zone card
    let white = Rgba([255, 255, 255, 255]);
    for y in card_y..(card_y + card_size) {
        for x in card_x..(card_x + card_size) {
            img.put_pixel(x, y, white);
        }
    }

    // Center the QR matrix inside the white card with generous quiet zone
    let quiet_zone = 32u32;
    let usable = card_size - quiet_zone * 2;
    let cell = (usable / modules).max(1);
    let qr_px = cell * modules;
    let offset_x = card_x + (card_size - qr_px) / 2;
    let offset_y = card_y + (card_size - qr_px) / 2;
    let dark = Rgba([15, 23, 42, 255]);

    for my in 0..modules {
        for mx in 0..modules {
            if qr[(mx as usize, my as usize)] == Color::Dark {
                let px0 = offset_x + mx * cell;
                let py0 = offset_y + my * cell;
                for py in py0..(py0 + cell) {
                    for px in px0..(px0 + cell) {
                        img.put_pixel(px, py, dark);
                    }
                }
            }
        }
    }

    img.save(output_path)
        .map_err(|e| format!("save splash png: {e}"))?;

    Ok(output_path.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_valid_1080p_qr_splash_png() {
        let tmp = std::env::temp_dir().join(format!(
            "project-ktv-test-splash-{}.png",
            std::process::id()
        ));
        let path = generate_idle_splash_png("http://192.168.1.42:8080", &tmp).unwrap();
        assert!(path.exists());
        let decoded = image::open(&path).unwrap();
        assert_eq!(decoded.width(), 1920);
        assert_eq!(decoded.height(), 1080);
        let _ = std::fs::remove_file(&path);
    }
}
