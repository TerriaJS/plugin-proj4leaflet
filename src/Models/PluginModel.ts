import { computed, makeObservable, reaction, runInAction, when } from "mobx";
import {
  CatalogMemberMixin,
  CreateModel,
  ViewerMode
} from "terriajs-plugin-api";
import TilingSchemeRegistry from "terriajs/lib/Map/ImageryProvider/TilingSchemeRegistry";
import LoadableStratum from "terriajs/lib/Models/Definition/LoadableStratum";
import {
  BaseModel,
  ModelConstructorParameters
} from "terriajs/lib/Models/Definition/Model";
import StratumOrder from "terriajs/lib/Models/Definition/StratumOrder";
import createStratumInstance from "terriajs/lib/Models/Definition/createStratumInstance";
import PreviewViewer from "terriajs/lib/ViewModels/PreviewViewer";
import TerriaViewer from "terriajs/lib/ViewModels/TerriaViewer";
import { CrsModel, isCrsHandledByTerria, isCrsModel, isKnownCrs } from "./Crs";
import CrsModelStratum from "./CrsModelStratum";
import PluginModelTraits, {
  CrsDefinitionTraits,
  USE_BASEMAP_CRS
} from "./PluginModelTraits";
import Proj4TilingScheme from "./Proj4TilingScheme";
import UnsupportedModelStratum from "./UnsupportedModelStratum";
import defaultCrsDefinitions from "./defaultCrsDefinitions";

export default class PluginModel extends CreateModel(PluginModelTraits) {
  static readonly type = "customProjections";
  readonly type = PluginModel.type;

  constructor(...args: ModelConstructorParameters) {
    super(...args);
    makeObservable(this);

    if (this.uniqueId === PluginModel.type) {
      this.setup();
    } else {
      console.error(
        `Ignoring custom projections configuration with ID "${this.uniqueId}". Only configuration with ID "${this.type}" are used.`
      );
    }
  }

  /**
   * Setup overrides (only when the plugin is enabled)
   *
   * Note that we don't currently destroy the setup once the plugin has been enabled!
   */
  private setup() {
    // Runs once when the plugin has been enabled
    when(
      () => this.enabled === true,
      () => {
        this.strata.set(
          PluginDefaultStratum.stratumName,
          new PluginDefaultStratum(this)
        );
        this.registerProj4TilingSchemeGenerator();
        this.overrideLeafletViewer();
        this.overrideModels();
      }
    );
  }

  /**
   * Register our custom tiling scheme generator with Terria
   */
  private registerProj4TilingSchemeGenerator() {
    TilingSchemeRegistry.register(Proj4TilingScheme.tilingSchemeName, (crs) => {
      // Build custom tiling scheme only if it is a custom CRS that we support
      // and not handled by Terria
      if (
        !crs ||
        isCrsHandledByTerria(crs) ||
        !this.allAvailableCrs.includes(crs)
      ) {
        return;
      }

      // Build the tiling scheme for the custom CRS
      const definition = this.crsDefinitions.find((def) => def.crs === crs);
      return Proj4TilingScheme.build(crs, definition);
    });
  }

  private overrideModels() {
    reaction(
      () => this.terria.modelValues,
      (models) => {
        models.forEach((model) => {
          if (isCrsModel(model)) {
            CrsModelStratum.ensureStratum(model, this);
          } else if (CatalogMemberMixin.isMixedInto(model)) {
            UnsupportedModelStratum.ensureStratum(model, this);
          }
        });
      },
      { fireImmediately: true }
    );
  }

  overrideLeafletViewer() {
    const originalLoader = TerriaViewer.ViewerLoaders.leaflet;
    TerriaViewer.ViewerLoaders.leaflet = async (viewer) => {
      let mapCrs: string | undefined;
      if (viewer instanceof PreviewViewer) {
        // If this is a preview viewer use the CRS of the previewed item as the map CRS.
        if (isCrsModel(viewer.previewed)) {
          mapCrs = viewer.previewed.previewCrs;
        }
      } else {
        mapCrs = this.activeCrs;
      }

      if (!mapCrs || isCrsHandledByTerria(mapCrs)) {
        return originalLoader(viewer);
      }

      const mapCrsDefinition = this.crsDefinitions.find(
        (def) => def.crs === mapCrs
      );

      const { buildProjCrs, generateCustomCrsLeafletViewer } = await import(
        "./CustomCrsLeaflet"
      );

      return runInAction(() => {
        const projCrs =
          mapCrs && !isCrsHandledByTerria(mapCrs)
            ? buildProjCrs(mapCrs, mapCrsDefinition)
            : undefined;

        if (!projCrs) {
          return originalLoader(viewer);
        }

        return generateCustomCrsLeafletViewer(projCrs);
      });
    };
  }

  /**
   * CRS of active main viewer base map
   */
  @computed
  get baseMapCrs(): string | undefined {
    return isCrsModel(this.terria.mainViewer.baseMap)
      ? this.terria.mainViewer.baseMap.crs
      : isCrsModel(this.terria.mainViewer.loadingBaseMap)
      ? this.terria.mainViewer.loadingBaseMap.crs
      : undefined;
  }

  /**
   * The CRS to use in 2D mode
   */
  @computed
  get activeCrs(): string | undefined {
    if (this.terria.mainViewer.viewerMode !== ViewerMode.Leaflet) {
      return;
    }

    const crs =
      this.selectedCrs === USE_BASEMAP_CRS ? this.baseMapCrs : this.selectedCrs;

    return crs && this.allAvailableCrs.includes(crs) && isKnownCrs(crs)
      ? crs
      : "EPSG:3857";
  }

  @computed
  get allAvailableCrs(): string[] {
    return [...this.availableCrs, "EPSG:3857"].filter(isKnownCrs);
  }

  /**
   * Returns the CRS to use for the given model
   */
  getModelCrsOverride(model: CrsModel): string | undefined {
    const viewer = this.terria.mainViewer;
    const baseMap = viewer.baseMap ?? viewer.loadingBaseMap;
    if ((baseMap as any) === model) {
      // To avoid cyclic dependency, base maps must define their CRS in catalog definition
      return;
    }

    return this.activeCrs
      ? model.availableCrs.find((crs) => crs === this.activeCrs)
      : undefined;
  }
}

class PluginDefaultStratum extends LoadableStratum(PluginModelTraits) {
  static readonly stratumName = "proj4leafletPluginDefaultStratum";

  readonly model: PluginModel;

  constructor(model: PluginModel) {
    super();
    this.model = model;
  }

  duplicateLoadableStratum(model: BaseModel): this {
    return new PluginDefaultStratum(model as PluginModel) as this;
  }

  /**
   * Load default crs definitions
   */
  @computed
  get crsDefinitions() {
    return defaultCrsDefinitions.map((def) =>
      createStratumInstance(CrsDefinitionTraits, def)
    );
  }
}

StratumOrder.addLoadStratum(PluginDefaultStratum.stratumName);
