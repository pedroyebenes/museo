const isMobile =
  window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;

export function getQualityProfile() {
  if (isMobile) {
    return {
      isMobile: true,
      antialias: false,
      shadows: false,
      shadowMapSize: 0,
      maxPixelRatio: 1,
      maxTextureSize: 1024,
      floorSegments: 56,
      domeWidthSegments: 48,
      domeHeightSegments: 24,
      torusSegments: 48,
      columnSegments: 14,
      architectureTextureSize: {
        wall: 512,
        wainscotW: 512,
        wainscotH: 256,
        floor: 512,
        marble: 512,
        ceiling: 512,
      },
      anisotropy: 4,
      enableNormalMaps: true,
    };
  }
  return {
    isMobile: false,
    antialias: true,
    shadows: true,
    shadowMapSize: 2048,
    maxPixelRatio: 2,
    maxTextureSize: 2048,
    floorSegments: 84,
    domeWidthSegments: 72,
    domeHeightSegments: 40,
    torusSegments: 96,
    columnSegments: 20,
    architectureTextureSize: {
      wall: 512,
      wainscotW: 512,
      wainscotH: 256,
      floor: 1024,
      marble: 1024,
      ceiling: 512,
    },
    anisotropy: 8,
    enableNormalMaps: true,
  };
}
