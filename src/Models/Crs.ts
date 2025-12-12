import proj4 from "proj4";
import extraProj4Definitions from "proj4js-definitions";
import ImageryProvider from "terriajs-cesium/Source/Scene/ImageryProvider";
import {
  CatalogMemberTraits,
  MappableMixin,
  MappableTraits,
  Model,
  mixTraits
} from "terriajs-plugin-api";
import hasTraits from "terriajs/lib/Models/Definition/hasTraits";
import CrsTraits, {
  SUPPORTED_CRS_3857,
  SUPPORTED_CRS_4326
} from "terriajs/lib/Traits/TraitsClasses/CrsTraits";
import ImageryProviderTraits from "terriajs/lib/Traits/TraitsClasses/ImageryProviderTraits";
import LegendOwnerTraits from "terriajs/lib/Traits/TraitsClasses/LegendOwnerTraits";

export const Proj4LeafletTilingSchemeGeneratorName =
  "proj4LeafletTilingSchemeGenerator";

export type CrsModel = Model<CrsModelTraits> &
  MappableMixin.Instance & {
    getImageryProviderForCrs: (crs: string) => ImageryProvider;
  };

export class CrsModelTraits extends mixTraits(
  CrsTraits,
  MappableTraits,
  ImageryProviderTraits,
  CatalogMemberTraits,
  LegendOwnerTraits
) {}

export function isCrsModel(model: any): model is CrsModel {
  return (
    MappableMixin.isMixedInto(model) &&
    hasTraits(model, CrsTraits, "crs") &&
    hasTraits(model, MappableTraits, "show") &&
    "getImageryProviderForCrs" in model
  );
}

export const standardTerriaCrs = [...SUPPORTED_CRS_3857, ...SUPPORTED_CRS_4326];

export function isCrsHandledByTerria(crs: string): boolean {
  return standardTerriaCrs.includes(crs);
}

// This unfortunately has a side effect. Projections previously unknown to
// Terria will become known.
proj4.defs(extraProj4Definitions);

export function isKnownCrs(crs: string): boolean {
  return crs in proj4.defs;
}
