import { buildAdminGallery } from "./admin-gallery.js";
import { buildGallery } from "./gallery.js";

export default async function globalTeardown(): Promise<void> {
  buildGallery();
  buildAdminGallery();
}
