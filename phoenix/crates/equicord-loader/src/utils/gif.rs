// Turns an image into a GIF with GDI+, which every Windows has.

#[cfg(not(windows))]
pub fn to_gif(_bytes: &[u8], _max_side: u32) -> Result<Vec<u8>, String> {
    Err("Making GIFs only works on Windows".to_owned())
}

#[cfg(windows)]
pub use windows::to_gif;

#[cfg(windows)]
mod windows {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};

    const MAX_PIXELS: u64 = 120_000_000;
    const ORIENTATION: u32 = 0x112;
    const ARGB_32: i32 = 0x0026_200A;
    const INDEXED_8: i32 = 0x0003_0803;
    const OPTIMAL_PALETTE: i32 = 1;
    const CUSTOM_PALETTE: i32 = 0;
    const ERROR_DIFFUSION: i32 = 9;
    const BICUBIC: i32 = 7;
    const HIGH_QUALITY: i32 = 2;
    static GIF_ENCODER: Guid = Guid(0x557c_f402, 0x1a04, 0x11d3, [0x9a, 0x73, 0, 0, 0xf8, 0x1e, 0xf3, 0x2e]);

    #[repr(C)]
    struct Guid(u32, u16, u16, [u8; 8]);

    #[repr(C)]
    struct StartupInput {
        version: u32,
        debug_callback: *const c_void,
        no_background_thread: i32,
        no_external_codecs: i32,
    }

    #[repr(C)]
    struct Palette {
        flags: u32,
        count: u32,
        entries: [u32; 256],
    }

    #[link(name = "gdiplus")]
    unsafe extern "system" {
        fn GdiplusStartup(token: *mut usize, input: *const StartupInput, output: *mut c_void) -> i32;
        fn GdiplusShutdown(token: usize);
        fn GdipCreateBitmapFromStream(stream: *mut c_void, bitmap: *mut *mut c_void) -> i32;
        fn GdipCreateBitmapFromScan0(
            width: i32,
            height: i32,
            stride: i32,
            format: i32,
            scan0: *const u8,
            bitmap: *mut *mut c_void,
        ) -> i32;
        fn GdipDisposeImage(image: *mut c_void) -> i32;
        fn GdipGetImageWidth(image: *mut c_void, width: *mut u32) -> i32;
        fn GdipGetImageHeight(image: *mut c_void, height: *mut u32) -> i32;
        fn GdipGetPropertyItemSize(image: *mut c_void, id: u32, size: *mut u32) -> i32;
        fn GdipGetPropertyItem(image: *mut c_void, id: u32, size: u32, item: *mut c_void) -> i32;
        fn GdipImageRotateFlip(image: *mut c_void, kind: i32) -> i32;
        fn GdipGetImageGraphicsContext(image: *mut c_void, graphics: *mut *mut c_void) -> i32;
        fn GdipDeleteGraphics(graphics: *mut c_void) -> i32;
        fn GdipSetInterpolationMode(graphics: *mut c_void, mode: i32) -> i32;
        fn GdipSetPixelOffsetMode(graphics: *mut c_void, mode: i32) -> i32;
        fn GdipDrawImageRectI(
            graphics: *mut c_void,
            image: *mut c_void,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
        ) -> i32;
        fn GdipInitializePalette(
            palette: *mut Palette,
            kind: i32,
            colors: i32,
            transparent: i32,
            bitmap: *mut c_void,
        ) -> i32;
        fn GdipBitmapConvertFormat(
            bitmap: *mut c_void,
            format: i32,
            dither: i32,
            palette_kind: i32,
            palette: *mut Palette,
            alpha_threshold: f32,
        ) -> i32;
        fn GdipSaveImageToStream(
            image: *mut c_void,
            stream: *mut c_void,
            encoder: *const Guid,
            parameters: *const c_void,
        ) -> i32;
    }

    #[link(name = "shlwapi")]
    unsafe extern "system" {
        fn SHCreateMemStream(data: *const u8, size: u32) -> *mut c_void;
    }

    struct Session(usize);

    impl Drop for Session {
        fn drop(&mut self) {
            // SAFETY: the token came from GdiplusStartup.
            unsafe { GdiplusShutdown(self.0) }
        }
    }

    struct Image(*mut c_void);

    impl Drop for Image {
        fn drop(&mut self) {
            // SAFETY: the image is live and only disposed here.
            unsafe { GdipDisposeImage(self.0) };
        }
    }

    type Release = unsafe extern "system" fn(*mut c_void) -> u32;
    type Read = unsafe extern "system" fn(*mut c_void, *mut u8, u32, *mut u32) -> i32;
    type Seek = unsafe extern "system" fn(*mut c_void, i64, u32, *mut u64) -> i32;

    /// An IStream over memory.
    struct Stream(*mut c_void);

    impl Stream {
        fn new(data: &[u8]) -> Result<Self, String> {
            let size = u32::try_from(data.len()).map_err(|_| "The image is too big")?;
            let start = if data.is_empty() { null() } else { data.as_ptr() };
            // SAFETY: the bytes are copied by the call.
            let stream = unsafe { SHCreateMemStream(start, size) };
            if stream.is_null() {
                return Err("Not enough memory for the image".to_owned());
            }
            Ok(Self(stream))
        }

        /// # Safety
        /// `T` must be the type of the method at `index` in IStream's table.
        unsafe fn method<T: Copy>(&self, index: usize) -> T {
            let table = *self.0.cast::<*const usize>();
            table.add(index).cast::<T>().read()
        }

        fn read_all(&self) -> Vec<u8> {
            let mut out = Vec::new();
            let mut chunk = [0u8; 16384];
            // SAFETY: Read and Seek are IStream's fourth and sixth methods, and the buffer outlives the calls.
            unsafe {
                self.method::<Seek>(5)(self.0, 0, 0, null_mut());
                loop {
                    let mut read = 0;
                    let result = self.method::<Read>(3)(self.0, chunk.as_mut_ptr(), chunk.len() as u32, &raw mut read);
                    if result < 0 || read == 0 {
                        return out;
                    }
                    out.extend_from_slice(&chunk[..read as usize]);
                }
            }
        }
    }

    impl Drop for Stream {
        fn drop(&mut self) {
            // SAFETY: Release is IUnknown's third method, and this is the only reference kept here.
            unsafe { self.method::<Release>(2)(self.0) };
        }
    }

    fn check(status: i32, what: &str) -> Result<(), String> {
        if status == 0 {
            Ok(())
        } else {
            Err(format!("{what} (GDI+ {status})"))
        }
    }

    /// Photos from phones are often stored on their side, with a note that says how to turn them.
    unsafe fn turn_upright(image: &Image) {
        let mut size = 0;
        if GdipGetPropertyItemSize(image.0, ORIENTATION, &raw mut size) != 0 || size < 26 {
            return;
        }
        let mut item = vec![0u64; (size as usize).div_ceil(8)];
        if GdipGetPropertyItem(image.0, ORIENTATION, size, item.as_mut_ptr().cast()) != 0 {
            return;
        }
        // id, length, type and then a pointer to the value, which is in the same buffer.
        let value = item[2] as *const u16;
        if value.is_null() {
            return;
        }
        let kind = match value.read_unaligned() {
            2 => 4,
            3 => 2,
            4 => 6,
            5 => 5,
            6 => 1,
            7 => 7,
            8 => 3,
            _ => return,
        };
        GdipImageRotateFlip(image.0, kind);
    }

    pub fn to_gif(bytes: &[u8], max_side: u32) -> Result<Vec<u8>, String> {
        const UNREADABLE: &str = "That file is not an image that can be read";
        let input = StartupInput {
            version: 1,
            debug_callback: null(),
            no_background_thread: 0,
            no_external_codecs: 0,
        };
        let mut token = 0;
        // SAFETY: every out pointer is a live local, and what the calls return is released by the guards, the
        // session last.
        unsafe {
            check(
                GdiplusStartup(&raw mut token, &raw const input, null_mut()),
                "GDI+ did not start",
            )?;
            let _session = Session(token);
            let source = Stream::new(bytes)?;
            let mut bitmap = null_mut();
            check(GdipCreateBitmapFromStream(source.0, &raw mut bitmap), UNREADABLE)?;
            let image = Image(bitmap);
            turn_upright(&image);

            let (mut width, mut height) = (0, 0);
            check(GdipGetImageWidth(image.0, &raw mut width), UNREADABLE)?;
            check(GdipGetImageHeight(image.0, &raw mut height), UNREADABLE)?;
            if width == 0 || height == 0 {
                return Err(UNREADABLE.to_owned());
            }
            if u64::from(width) * u64::from(height) > MAX_PIXELS {
                return Err("The image is too big".to_owned());
            }
            let scale = (f64::from(max_side.clamp(1, 4096)) / f64::from(width.max(height))).min(1.0);
            let side = |length: u32| (f64::from(length) * scale).round().max(1.0) as i32;
            let (width, height) = (side(width), side(height));

            let mut bitmap = null_mut();
            check(
                GdipCreateBitmapFromScan0(width, height, 0, ARGB_32, null(), &raw mut bitmap),
                "Not enough memory for the image",
            )?;
            let small = Image(bitmap);
            let mut graphics = null_mut();
            check(
                GdipGetImageGraphicsContext(small.0, &raw mut graphics),
                "The image could not be resized",
            )?;
            GdipSetInterpolationMode(graphics, BICUBIC);
            GdipSetPixelOffsetMode(graphics, HIGH_QUALITY);
            let drawn = GdipDrawImageRectI(graphics, image.0, 0, 0, width, height);
            GdipDeleteGraphics(graphics);
            check(drawn, UNREADABLE)?;

            let mut palette = Palette {
                flags: 0,
                count: 256,
                entries: [0; 256],
            };
            check(
                GdipInitializePalette(&raw mut palette, OPTIMAL_PALETTE, 256, 1, small.0),
                "The colors could not be chosen",
            )?;
            check(
                GdipBitmapConvertFormat(
                    small.0,
                    INDEXED_8,
                    ERROR_DIFFUSION,
                    CUSTOM_PALETTE,
                    &raw mut palette,
                    50.0,
                ),
                "The colors could not be changed",
            )?;
            let out = Stream::new(&[])?;
            check(
                GdipSaveImageToStream(small.0, out.0, &raw const GIF_ENCODER, null()),
                "The GIF could not be made",
            )?;
            Ok(out.read_all())
        }
    }

    #[cfg(test)]
    mod tests {
        use super::to_gif;

        fn bmp(width: u32, height: u32) -> Vec<u8> {
            let size = (width * 3).next_multiple_of(4) * height;
            let mut out = b"BM".to_vec();
            for value in [54 + size, 0, 54, 40, width, height, 1 | (24 << 16), 0, size, 0, 0, 0, 0] {
                out.extend(value.to_le_bytes());
            }
            out.resize(54 + size as usize, 0x40);
            out
        }

        #[test]
        fn a_picture_becomes_a_gif_that_fits() {
            let gif = to_gif(&bmp(400, 200), 100).unwrap();
            assert!(gif.starts_with(b"GIF89a"));
            assert_eq!(gif[6..10], [100, 0, 50, 0]);
            assert_eq!(gif.last(), Some(&0x3b));
            let small = to_gif(&bmp(8, 4), 512).unwrap();
            assert_eq!(small[6..10], [8, 0, 4, 0], "small pictures are not enlarged");
        }

        #[test]
        fn what_is_not_a_picture_is_refused() {
            assert!(to_gif(b"hello", 100).is_err());
            assert!(to_gif(&[], 100).is_err());
        }
    }
}
